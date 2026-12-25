import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isObjectIdOrHexString } from 'mongoose';
import { apiError } from 'src/common/api-error';
import { AnswerEscalationDto } from 'src/model/dtos/escalation/answerEscalation.dto';
import { CloseEscalationDto } from 'src/model/dtos/escalation/closeEscalation.dto';
import { LinkEscalationDto } from 'src/model/dtos/escalation/linkEscalation.dto';
import { ListEscalationsDto } from 'src/model/dtos/escalation/listEscalations.dto';
import {
  Assignment,
  AssignmentDocument,
} from 'src/model/schemas/assignment.schema';
import {
  Escalation,
  EscalationDocument,
} from 'src/model/schemas/escalation.schema';
import { FaqEntry, FaqEntryDocument } from 'src/model/schemas/faqEntry.schema';
import { Role } from 'src/model/schemas/user.schema';
import { AssignmentAccess, AuthUser } from '../assignment/assignment-access';
import { FaqService } from '../faq/faq.service';
import { FaqView, toFaqNotice, toFaqView } from '../faq/faq-views';
import {
  FAQ_WITHDRAWN_NOTE,
  NotificationService,
} from '../notification/notification.service';
import { EscalationLecturerView, toLecturerView } from './escalation-views';

const LIST_LIMIT = 200;
const RESUME_LIMIT = 20;

type Resolution = Pick<Escalation, 'status'> &
  Partial<Pick<Escalation, 'resolution' | 'faqEntryId' | 'resolutionNote'>>;

// Lần gọi lại chỉ được nhận khi cùng một loại việc với lần đầu.
type Action = 'answer' | 'link' | 'close';
const actionOf = (e: Escalation): Action =>
  e.status === 'closed' ? 'close' : e.resolution ? 'answer' : 'link';

@Injectable()
export class EscalationService {
  private readonly logger = new Logger(EscalationService.name);

  constructor(
    @InjectModel(Escalation.name)
    private readonly escalationModel: Model<EscalationDocument>,
    @InjectModel(Assignment.name)
    private readonly assignmentModel: Model<AssignmentDocument>,
    @InjectModel(FaqEntry.name)
    private readonly faqModel: Model<FaqEntryDocument>,
    private readonly access: AssignmentAccess,
    private readonly faq: FaqService,
    private readonly notifications: NotificationService,
  ) {}

  async list(
    user: AuthUser,
    dto: ListEscalationsDto,
    requestId: string,
  ): Promise<EscalationLecturerView[]> {
    const assignments: AssignmentDocument[] = dto.assignmentId
      ? [await this.access.findManageable(user, dto.assignmentId)]
      : await this.assignmentModel
          .find(user.role === Role.ADMIN ? {} : { lecturerIds: user.userId })
          .exec();
    const byId = new Map(assignments.map((a) => [String(a._id), a]));
    await this.resume(byId, requestId);
    const escalations = await this.escalationModel
      .find({
        assignmentId: { $in: [...byId.keys()] },
        ...(dto.status ? { status: dto.status } : {}),
      })
      .sort({ createdAt: -1, _id: -1 })
      .limit(LIST_LIMIT)
      .exec();
    return escalations.map((e) =>
      toLecturerView(e, byId.get(String(e.assignmentId)).title),
    );
  }

  async answer(
    user: AuthUser,
    id: string,
    dto: AnswerEscalationDto,
    requestId: string,
  ): Promise<{ escalation: EscalationLecturerView; faq: FaqView }> {
    const { escalation, assignment } = await this.resolve(
      user,
      id,
      'answer',
      requestId,
      async (open, assignment) => ({
        status: 'answered',
        resolution: await this.faq.prepare(assignment, {
          ...dto,
          question: dto.question ?? open.question,
        }),
      }),
    );
    const entry = await this.faqModel.findById(escalation.faqEntryId).exec();
    return {
      escalation: toLecturerView(escalation, assignment.title),
      faq: toFaqView(entry),
    };
  }

  async link(
    user: AuthUser,
    id: string,
    dto: LinkEscalationDto,
    requestId: string,
  ): Promise<EscalationLecturerView> {
    const { escalation, assignment } = await this.resolve(
      user,
      id,
      'link',
      requestId,
      async (open) => {
        const entry = await this.faqModel
          .findOne({
            _id: dto.faqEntryId,
            assignmentId: String(open.assignmentId),
          })
          .exec();
        if (!entry) throw apiError('faq_not_found', 'Không tìm thấy mục FAQ');
        if (entry.status !== 'published') {
          throw apiError('faq_retired', 'Mục FAQ này đã được rút hoặc sửa');
        }
        return { status: 'answered', faqEntryId: String(entry._id) };
      },
    );
    return toLecturerView(escalation, assignment.title);
  }

  async close(
    user: AuthUser,
    id: string,
    dto: CloseEscalationDto,
    requestId: string,
  ): Promise<EscalationLecturerView> {
    const { escalation, assignment } = await this.resolve(
      user,
      id,
      'close',
      requestId,
      async () => ({ status: 'closed', resolutionNote: dto.note }),
    );
    return toLecturerView(escalation, assignment.title);
  }

  // Các bước sau khi đã giành câu chuyển: tạo và nạp FAQ, báo người hỏi, ghi `settledAt`.
  // Bước đã xong thì bỏ qua, nên gọi lại bao nhiêu lần cũng ra một FAQ, một thông báo.
  // Trả false khi ai-api không trả lời.
  async finish(
    escalation: EscalationDocument,
    assignment: AssignmentDocument,
    requestId: string,
  ): Promise<boolean> {
    if (escalation.settledAt) return true;
    const _id = escalation._id;
    let entry: FaqEntryDocument | null = null;
    let answered = true;
    if (escalation.resolution) {
      entry = await this.faq.ensureEntry(
        assignment,
        escalation.resolution,
        String(escalation.answeredBy),
        { sourceEscalationId: String(_id) },
      );
      if (!escalation.faqEntryId) {
        await this.escalationModel
          .updateOne({ _id }, { $set: { faqEntryId: entry._id } })
          .exec();
      }
      answered = await this.faq.sendIngestion(entry, assignment, requestId);
    } else if (escalation.faqEntryId) {
      entry = await this.faqModel.findById(escalation.faqEntryId).exec();
    }
    if (await this.notifyAsker(escalation, entry, requestId)) {
      await this.escalationModel
        .updateOne({ _id }, { $set: { settledAt: new Date() } })
        .exec();
    }
    return answered;
  }

  // Khung chung của answer, link, close (C6): kiểm quyền, kiểm đầu vào khi câu còn `open`,
  // giành bằng một `updateOne` nguyên tử, rồi `finish`. Người thua không để lại gì.
  private async resolve(
    user: AuthUser,
    id: string,
    action: Action,
    requestId: string,
    buildResolution: (
      open: EscalationDocument,
      assignment: AssignmentDocument,
    ) => Promise<Resolution>,
  ): Promise<{
    escalation: EscalationDocument;
    assignment: AssignmentDocument;
  }> {
    // Gọi lại sau mỗi bước ghi: sinh viên có thể vừa xoá dữ liệu của mình.
    const find = async () => {
      const found = isObjectIdOrHexString(id)
        ? await this.escalationModel.findById(id).exec()
        : null;
      if (!found) {
        throw apiError(
          'escalation_not_found',
          'Không tìm thấy câu hỏi đã chuyển',
        );
      }
      return found;
    };
    let escalation = await find();
    const assignment = await this.access.findManageable(
      user,
      String(escalation.assignmentId),
    );
    let claimed = false;
    if (escalation.status === 'open') {
      const resolution = await buildResolution(escalation, assignment);
      const { matchedCount } = await this.escalationModel
        .updateOne(
          { _id: escalation._id, status: 'open' },
          {
            $set: {
              ...resolution,
              answeredBy: user.userId,
              resolvedAt: new Date(),
            },
          },
        )
        .exec();
      claimed = matchedCount > 0;
      escalation = await find();
    }
    // Chính người đã giành gọi lại khi việc chưa xong: làm nốt, nội dung lần đầu thắng.
    const resumable =
      !escalation.settledAt &&
      String(escalation.answeredBy) === user.userId &&
      actionOf(escalation) === action;
    if (!claimed && !resumable) {
      throw apiError(
        'escalation_not_open',
        'Câu hỏi này đã được giải quyết trước đó',
      );
    }
    await this.finish(escalation, assignment, requestId);
    return { escalation: await find(), assignment };
  }

  // Làm nốt việc dở mỗi khi giảng viên đọc danh sách; lỗi không làm hỏng lần đọc.
  private async resume(
    assignments: Map<string, AssignmentDocument>,
    requestId: string,
  ): Promise<void> {
    const unsettled = await this.escalationModel
      .find({
        assignmentId: { $in: [...assignments.keys()] },
        status: { $in: ['answered', 'closed'] },
        settledAt: { $exists: false },
      })
      .limit(RESUME_LIMIT)
      .exec();
    const logFailure = (escalationId: string) => (error: unknown) =>
      this.logger.error(
        `escalation_resume_failed ${(error as Error).name} requestId=${requestId} escalationId=${escalationId}`,
      );
    const answered = await Promise.all(
      unsettled.map((e) =>
        this.finish(
          e,
          assignments.get(String(e.assignmentId)),
          requestId,
        ).catch((error) => {
          logFailure(String(e._id))(error);
          return true;
        }),
      ),
    );
    // `sync` chỉ chờ thêm một hạn chờ nữa rồi cũng dừng.
    if (answered.includes(false)) return;
    await this.faq
      .sync([...assignments.values()], requestId)
      .catch(logFailure('-'));
  }

  // false khi chưa báo được: câu chuyển ở lại chưa xong để lần đọc sau báo lại (C6b).
  private async notifyAsker(
    escalation: EscalationDocument,
    entry: FaqEntryDocument | null,
    requestId: string,
  ): Promise<boolean> {
    const escalationId = String(escalation._id);
    const sessionId = String(escalation.sessionId);
    const ids = `requestId=${requestId} escalationId=${escalationId}`;
    try {
      const asker = await this.notifications.resolveAskerUserId(sessionId);
      if (!asker) {
        this.logger.warn(`escalation_asker_missing ${ids}`);
        return true;
      }
      // Mục có thể đã bị sửa hoặc rút từ lúc câu chuyển được giải quyết.
      const live = entry && (await this.faq.refreshNotices(String(entry._id)));
      await this.notifications.notify(asker, {
        kind: 'escalation_resolved',
        assignmentId: String(escalation.assignmentId),
        subjectId: escalationId,
        payload: {
          escalationId,
          messageId: String(escalation.messageId),
          sessionId,
          status: escalation.status,
          faq: live && toFaqNotice(live),
          note:
            entry && !live
              ? FAQ_WITHDRAWN_NOTE
              : (escalation.resolutionNote ?? null),
        },
      });
      // Sửa hoặc rút xen vào ngay trước khi chèn thì chưa thấy thông báo này: kiểm lại.
      if (entry) await this.faq.refreshNotices(String(entry._id));
      return true;
    } catch (error) {
      this.logger.error(
        `escalation_notify_failed ${(error as Error).name} ${ids}`,
      );
      return false;
    }
  }
}
