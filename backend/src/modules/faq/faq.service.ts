import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isObjectIdOrHexString } from 'mongoose';
import { apiError } from 'src/common/api-error';
import { isDuplicateKeyError } from 'src/common/mongo-errors';
import { findPersonalData, PersonalDataKind } from 'src/common/personal-data';
import { CreateFaqDto } from 'src/model/dtos/faq/createFaq.dto';
import { ListFaqDto } from 'src/model/dtos/faq/listFaq.dto';
import { ReviseFaqDto } from 'src/model/dtos/faq/reviseFaq.dto';
import {
  Assignment,
  AssignmentDocument,
} from 'src/model/schemas/assignment.schema';
import { Course, CourseDocument } from 'src/model/schemas/course.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import {
  FaqContent,
  FaqEntry,
  FaqEntryDocument,
} from 'src/model/schemas/faqEntry.schema';
import {
  AiClientService,
  AiServiceRejectedError,
  AiServiceUnavailableError,
} from '../ai/ai-client.service';
import { JobView } from '../ai/ai-contract';
import { AssignmentAccess, AuthUser } from '../assignment/assignment-access';
import { NotificationService } from '../notification/notification.service';
import { FaqView, toFaqNotice, toFaqView } from './faq-views';

const CONTEXT_NAME_MAX = 200;

const truncate = (text: string, max: number) =>
  Array.from(text).slice(0, max).join('');

// Mục đã rút mà chưa gỡ khỏi kho, hoặc chưa có mục thay thế (C5a).
const UNSETTLED = {
  status: 'retired',
  $or: [
    { removedAt: { $exists: false } },
    { replacement: { $exists: true }, replacedBy: { $exists: false } },
  ],
};

// Không nối được hoặc hết hạn chờ: gọi tiếp chỉ tốn thêm một hạn chờ. Có mã HTTP thì ai-api còn
// sống, một mục bị lỗi không được giữ việc của các mục khác.
const isSilent = (error: unknown) =>
  error instanceof AiServiceUnavailableError && error.status === undefined;

@Injectable()
export class FaqService {
  private readonly logger = new Logger(FaqService.name);

  constructor(
    @InjectModel(FaqEntry.name)
    private readonly faqModel: Model<FaqEntryDocument>,
    @InjectModel(Assignment.name)
    private readonly assignmentModel: Model<AssignmentDocument>,
    @InjectModel(Course.name)
    private readonly courseModel: Model<CourseDocument>,
    @InjectModel(DocumentFile.name)
    private readonly fileModel: Model<DocumentFile>,
    private readonly access: AssignmentAccess,
    private readonly ai: AiClientService,
    private readonly notifications: NotificationService,
  ) {}

  async create(
    user: AuthUser,
    dto: CreateFaqDto,
    requestId: string,
  ): Promise<FaqView> {
    const assignment = await this.access.findManageable(user, dto.assignmentId);
    const origin = dto.clientKey
      ? { assignmentId: String(assignment._id), clientKey: dto.clientKey }
      : undefined;
    // Gửi lại sau khi mất câu trả lời: mục đã có thì trả nó, không kiểm lại nội dung.
    const entry =
      (origin && (await this.faqModel.findOne(origin).exec())) ??
      (await this.ensureEntry(
        assignment,
        await this.prepare(assignment, dto),
        user.userId,
        origin,
      ));
    await this.sendIngestion(entry, assignment, requestId);
    return toFaqView(await this.faqModel.findById(entry._id).exec());
  }

  async list(
    user: AuthUser,
    dto: ListFaqDto,
    requestId: string,
  ): Promise<FaqView[]> {
    const assignment = await this.access.findManageable(user, dto.assignmentId);
    await this.sync([assignment], requestId);
    const entries = await this.faqModel
      .find({
        assignmentId: String(assignment._id),
        ...(dto.status ? { status: dto.status } : {}),
      })
      .sort({ seq: -1 })
      .exec();
    return entries.map(toFaqView);
  }

  async get(user: AuthUser, id: string, requestId: string): Promise<FaqView> {
    const { entry, assignment } = await this.load(user, id);
    await this.sync([assignment], requestId);
    return toFaqView(await this.faqModel.findById(entry._id).exec());
  }

  // Mục FAQ bất biến: một chuyển trạng thái nguyên tử rút mục cũ và giữ nội dung mới,
  // rồi `settle` làm các bước còn lại (C5). Trả mục mới.
  async revise(
    user: AuthUser,
    id: string,
    dto: ReviseFaqDto,
    requestId: string,
  ): Promise<FaqView> {
    const { entry, assignment } = await this.load(user, id);
    if (entry.status === 'published') {
      const replacement = await this.prepare(assignment, dto);
      if (!(await this.markRetired(entry, user, { replacement }))) {
        throw this.alreadyRetired();
      }
    } else if (!(await this.isUnfinishedRevisionOf(user, entry))) {
      throw this.alreadyRetired();
    }
    await this.settle(
      await this.faqModel.findById(entry._id).exec(),
      assignment,
      requestId,
    );
    return toFaqView(await this.findRevision(entry));
  }

  // Gọi lại được: mục đã rút thì chỉ làm nốt việc còn dở.
  async retire(
    user: AuthUser,
    id: string,
    requestId: string,
  ): Promise<FaqView> {
    const { entry, assignment } = await this.load(user, id);
    if (entry.status === 'published') await this.markRetired(entry, user);
    await this.settle(
      await this.faqModel.findById(entry._id).exec(),
      assignment,
      requestId,
    );
    return toFaqView(await this.faqModel.findById(entry._id).exec());
  }

  // Các bước sau khi rút: gỡ khỏi kho, tạo mục thay thế, sửa thông báo đã gửi, gửi job
  // của mục mới. Bước đã xong thì bỏ qua, nên gọi lại bao nhiêu lần cũng ra một kết quả.
  // Thông báo luôn được sửa trước khi ghi dấu cuối (`removedAt` khi rút hẳn, `replacedBy`
  // khi sửa): chết trước đó thì mục còn trong `UNSETTLED` và lần đọc sau làm lại.
  // Trả false khi ai-api không trả lời.
  async settle(
    entry: FaqEntryDocument,
    assignment: AssignmentDocument,
    requestId: string,
  ): Promise<boolean> {
    if (!entry.replacement) await this.refreshNotices(String(entry._id));
    const answered =
      !!entry.removedAt || (await this.removeFromStore(entry, requestId));
    if (!entry.replacement) return answered;
    const revision = await this.ensureEntry(
      assignment,
      entry.replacement,
      String(entry.retiredBy),
      { revisionOf: String(entry._id) },
    );
    await this.refreshNotices(String(entry._id));
    if (!entry.replacedBy) {
      await this.faqModel
        .updateOne({ _id: entry._id }, { $set: { replacedBy: revision._id } })
        .exec();
    }
    // Mục cũ chưa gỡ được thì hàm này không gọi ai-api, nên cả `settle` chờ nhiều nhất một lần.
    const sent = await this.sendIngestion(revision, assignment, requestId);
    return answered && sent;
  }

  // Đi từ mục đã báo tới mục đang có hiệu lực, sửa thông báo ở từng chặng; null khi câu
  // trả lời đã bị rút hẳn. Mỗi chặng đọc lại trạng thái sau khi ghi, và `EscalationService`
  // gọi lại sau khi chèn thông báo, nên chạy song song thì bên ghi sau luôn thấy bên kia.
  async refreshNotices(faqId: string): Promise<FaqEntryDocument | null> {
    let entry = await this.faqModel.findById(faqId).exec();
    while (entry?.status === 'retired') {
      const next = await this.findRevision(entry);
      // Bản sửa chưa được tạo: `settle` tạo xong sẽ gọi lại hàm này.
      if (!next && entry.replacement) return entry;
      await this.notifications.amendFaq(
        String(entry._id),
        next && toFaqNotice(next),
      );
      entry = next;
    }
    return entry;
  }

  // Kiểm nội dung giảng viên gửi, không ghi gì.
  async prepare(
    assignment: AssignmentDocument,
    input: {
      question: string;
      answer: string;
      appliesFromVersion?: number;
      acknowledgePersonalData?: boolean;
      acknowledgedKinds?: PersonalDataKind[];
    },
  ): Promise<FaqContent> {
    const spec = assignment.currentSpecId
      ? await this.fileModel.findById(assignment.currentSpecId).exec()
      : null;
    if (!spec) {
      throw apiError(
        'spec_not_confirmed',
        'Cần xác nhận một phiên bản đề trước khi viết FAQ',
      );
    }
    const appliesFromVersion = input.appliesFromVersion ?? spec.version;
    if (
      appliesFromVersion < 1 ||
      appliesFromVersion > assignment.specVersionSeq
    ) {
      throw apiError(
        'invalid_applies_from_version',
        'Bài tập lớn không có phiên bản đề này',
      );
    }
    const kinds = [
      ...new Set([
        ...findPersonalData(input.question),
        ...findPersonalData(input.answer),
      ]),
    ];
    const acknowledged =
      input.acknowledgePersonalData === true
        ? (input.acknowledgedKinds ?? kinds)
        : [];
    if (kinds.some((kind) => !acknowledged.includes(kind))) {
      throw apiError(
        'personal_data_found',
        'Nội dung có dấu hiệu chứa dữ liệu cá nhân, hãy sửa hoặc xác nhận trước khi lưu',
        { kinds },
      );
    }
    return {
      question: input.question,
      answer: input.answer,
      appliesFromVersion,
    };
  }

  // Có `origin` thì gọi lại bao nhiêu lần cũng ra một mục (unique index C6a). Không gửi job.
  async ensureEntry(
    assignment: AssignmentDocument,
    content: FaqContent,
    authorId: string,
    origin?:
      | { sourceEscalationId: string }
      | { revisionOf: string }
      | { assignmentId: string; clientKey: string },
  ): Promise<FaqEntryDocument> {
    const existing = origin && (await this.faqModel.findOne(origin).exec());
    if (existing) return existing;
    // $inc nguyên tử: hai giảng viên tạo cùng lúc nhận hai số khác nhau.
    const bumped = await this.assignmentModel
      .findOneAndUpdate(
        { _id: assignment._id },
        { $inc: { faqSeq: 1 } },
        { new: true },
      )
      .exec();
    if (!bumped) throw new NotFoundException('Assignment not found');
    try {
      return await this.faqModel.create({
        assignmentId: String(assignment._id),
        seq: bumped.faqSeq,
        question: content.question,
        answer: content.answer,
        appliesFromVersion: content.appliesFromVersion,
        authorId,
        status: 'published',
        ingestStatus: 'queued',
        ...origin,
      });
    } catch (error) {
      // Lời gọi song song đã tạo; số `seq` vừa cấp bỏ trống.
      if (!origin || !isDuplicateKeyError(error)) throw error;
      return this.faqModel.findOne(origin).exec();
    }
  }

  // Gửi một lần cho mỗi mục; ai-api tắt thì mục ở lại `queued` và lần đọc sau gửi lại.
  // Trả false khi ai-api không trả lời.
  async sendIngestion(
    entry: FaqEntryDocument,
    assignment: AssignmentDocument,
    requestId: string,
  ): Promise<boolean> {
    if (
      entry.status !== 'published' ||
      entry.ingestStatus !== 'queued' ||
      entry.ingestJobId ||
      (await this.hasPendingRemoval(entry))
    ) {
      return true;
    }
    const course = await this.courseModel.findById(assignment.courseId).exec();
    let set: Record<string, unknown>;
    try {
      const { jobId } = await this.ai.createIngestion(
        {
          kind: 'faq',
          documentId: String(entry._id),
          assignmentId: String(assignment._id),
          courseId: String(assignment.courseId),
          version: entry.appliesFromVersion,
          faq: {
            seq: entry.seq,
            question: entry.question,
            answer: entry.answer,
          },
          context: {
            courseName: truncate(course?.name ?? 'Không rõ', CONTEXT_NAME_MAX),
            assignmentTitle: truncate(assignment.title, CONTEXT_NAME_MAX),
          },
        },
        requestId,
      );
      set = { ingestJobId: jobId };
    } catch (error) {
      this.logAiError('faq_ingest_deferred', error, requestId, entry);
      if (!(error instanceof AiServiceRejectedError)) return !isSilent(error);
      // Gửi lại vô ích: ghi `failed` để lần đọc sau không gửi nữa (C13).
      set = {
        ingestStatus: 'failed',
        ingestError: {
          code: 'internal_error',
          message: `ai-api từ chối yêu cầu nạp (${error.status} ${error.code})`,
        },
      };
    }
    await this.faqModel
      .updateOne({ _id: entry._id, status: 'published' }, { $set: set })
      .exec();
    return true;
  }

  // Kéo trạng thái nạp và làm nốt việc dở mỗi khi giảng viên đọc; không có cron. ai-api im lặng
  // ở một pha thì bỏ các pha sau: mỗi lần đọc chờ nhiều nhất một `AI_REQUEST_TIMEOUT_MS`.
  async sync(
    assignments: AssignmentDocument[],
    requestId: string,
  ): Promise<void> {
    const byId = new Map(assignments.map((a) => [String(a._id), a]));
    // Trước khi gửi job: bản sửa chỉ được nạp sau khi mục cũ đã gỡ.
    const unsettled = await this.faqModel
      .find({ assignmentId: { $in: [...byId.keys()] }, ...UNSETTLED })
      .exec();
    const settled = await Promise.all(
      unsettled.map((entry) =>
        this.settle(
          entry,
          byId.get(String(entry.assignmentId)),
          requestId,
        ).catch((error) => {
          this.logger.error(
            `faq_settle_failed ${(error as Error).name} requestId=${requestId} faqId=${String(entry._id)}`,
          );
          return true;
        }),
      ),
    );
    if (settled.includes(false)) return;
    const pending = await this.faqModel
      .find({
        assignmentId: { $in: [...byId.keys()] },
        ingestStatus: { $in: ['queued', 'running'] },
      })
      .exec();
    const sent = await Promise.all(
      pending
        .filter((entry) => !entry.ingestJobId)
        .map((entry) =>
          this.sendIngestion(
            entry,
            byId.get(String(entry.assignmentId)),
            requestId,
          ),
        ),
    );
    if (sent.includes(false)) return;
    // Cả mục đã rút: trạng thái của nó cũng hiện ra cho giảng viên.
    await this.pullJobs(
      pending.filter((entry) => entry.ingestJobId),
      requestId,
    );
  }

  private async pullJobs(
    entries: FaqEntryDocument[],
    requestId: string,
  ): Promise<void> {
    if (entries.length === 0) return;
    let jobs: JobView[];
    try {
      jobs = await this.ai.queryJobs(
        entries.map((entry) => entry.ingestJobId),
        requestId,
      );
    } catch (error) {
      this.logAiError('faq_status_deferred', error, requestId);
      return; // trả dữ liệu đang có, không 500
    }
    const byId = new Map(jobs.map((job) => [job.jobId, job]));
    for (const entry of entries) {
      const job = byId.get(entry.ingestJobId);
      if (job?.documentId === String(entry._id)) {
        await this.applyJob(entry, job);
      }
    }
  }

  // Ánh xạ như `SpecVersionService.applyJob`; chỉ ghi khi trạng thái cũ còn nguyên.
  private async applyJob(entry: FaqEntryDocument, job: JobView): Promise<void> {
    const from = entry.ingestStatus;
    let set: Record<string, unknown>;
    if (job.status === 'succeeded') {
      set = { ingestStatus: 'ready' };
    } else if (job.status === 'failed') {
      set = {
        ingestStatus: 'failed',
        ingestError: {
          code: job.error?.code ?? 'internal_error',
          message: job.error?.message ?? '',
        },
      };
    } else if (
      (job.status === 'queued' || job.status === 'running') &&
      job.status !== from
    ) {
      set = { ingestStatus: job.status };
    } else {
      return;
    }
    await this.faqModel
      .updateOne({ _id: entry._id, ingestStatus: from }, { $set: set })
      .exec();
  }

  // Bản sửa chỉ vào kho khi mọi bản trước của chính nó đã được gỡ (C5b).
  private async hasPendingRemoval(entry: FaqEntryDocument): Promise<boolean> {
    let { revisionOf } = entry;
    while (revisionOf) {
      const ancestor = await this.faqModel.findById(revisionOf).exec();
      if (!ancestor) return false;
      if (!ancestor.removedAt) return true;
      revisionOf = ancestor.revisionOf;
    }
    return false;
  }

  // false khi mục không còn `published`: người khác đã rút hoặc sửa trước.
  private async markRetired(
    entry: FaqEntryDocument,
    user: AuthUser,
    extra: { replacement?: FaqContent } = {},
  ): Promise<boolean> {
    const { matchedCount } = await this.faqModel
      .updateOne(
        { _id: entry._id, status: 'published' },
        {
          $set: {
            status: 'retired',
            retiredAt: new Date(),
            retiredBy: user.userId,
            ...extra,
          },
        },
      )
      .exec();
    return matchedCount > 0;
  }

  private findRevision(entry: FaqEntryDocument) {
    return this.faqModel.findOne({ revisionOf: String(entry._id) }).exec();
  }

  // Lần sửa trước của chính người này đứt giữa chừng: chưa có mục mới, hoặc mục mới chưa gửi.
  private async isUnfinishedRevisionOf(
    user: AuthUser,
    entry: FaqEntryDocument,
  ): Promise<boolean> {
    if (!entry.replacement || String(entry.retiredBy) !== user.userId) {
      return false;
    }
    if (!entry.replacedBy) return true;
    const revision = await this.findRevision(entry);
    return (
      revision?.status === 'published' &&
      revision.ingestStatus === 'queued' &&
      !revision.ingestJobId
    );
  }

  // Gỡ được thì ghi `removedAt`. Trả false khi ai-api không trả lời.
  private async removeFromStore(
    entry: FaqEntryDocument,
    requestId: string,
  ): Promise<boolean> {
    try {
      await this.ai.deleteDocument(String(entry._id), requestId);
    } catch (error) {
      this.logAiError('faq_removal_deferred', error, requestId, entry);
      return !isSilent(error);
    }
    await this.faqModel
      .updateOne({ _id: entry._id }, { $set: { removedAt: new Date() } })
      .exec();
    return true;
  }

  private alreadyRetired() {
    return apiError('faq_retired', 'Mục FAQ này đã được rút hoặc sửa');
  }

  private async load(user: AuthUser, id: string) {
    const entry = isObjectIdOrHexString(id)
      ? await this.faqModel.findById(id).exec()
      : null;
    if (!entry) throw apiError('faq_not_found', 'Không tìm thấy mục FAQ');
    const assignment = await this.access.findManageable(
      user,
      String(entry.assignmentId),
    );
    return { entry, assignment };
  }

  // Log chỉ có mã và id; lỗi không phải của ai-api thì ném tiếp.
  private logAiError(
    event: string,
    error: unknown,
    requestId: string,
    entry?: FaqEntryDocument,
  ): void {
    const ids = `requestId=${requestId} faqId=${entry ? String(entry._id) : '-'}`;
    if (error instanceof AiServiceUnavailableError) {
      const line = `${event} reason=${error.reason} status=${error.status ?? '-'} ${ids}`;
      if (error.reason === 'misconfigured') this.logger.error(line);
      else this.logger.warn(line);
    } else if (error instanceof AiServiceRejectedError) {
      this.logger.warn(
        `${event} rejected status=${error.status} code=${error.code} ${ids}`,
      );
    } else {
      throw error;
    }
  }
}
