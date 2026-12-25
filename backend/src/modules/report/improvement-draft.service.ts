import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isObjectIdOrHexString, Model } from 'mongoose';
import { apiError } from 'src/common/api-error';
import { AI_SERVICE_CONFIG, AiServiceConfig } from 'src/config/ai-service';
import { DocumentFile } from 'src/model/schemas/document.schema';
import {
  ImprovementDraft,
  ImprovementDraftStatus,
} from 'src/model/schemas/improvementDraft.schema';
import {
  AiClientService,
  AiServiceRejectedError,
} from '../ai/ai-client.service';
import {
  ImprovementDraftRequest,
  ImprovementDraftResponse,
} from '../ai/ai-contract';
import { logAiError } from '../ai/log-ai-error';
import { AssignmentAccess, AuthUser } from '../assignment/assignment-access';
import { toUserRef } from '../chat/user-ref';
import { MIN_GROUP_SIZE, suppressSmallGroups } from './report-math';
import { ReportService } from './report.service';

const LIST_LIMIT = 20;
// Giới hạn tiêu đề của C6; tiêu đề mục lấy từ file đề nên có thể dài hơn.
const MAX_TITLE_LENGTH = 200;
// Giới hạn số hàng của C6: gửi hơn thì ai-api từ chối cả yêu cầu.
const MAX_ROWS = 200;

// Hình của C3 (hợp đồng M6).
export interface ImprovementDraftView {
  id: string;
  assignmentId: string;
  aiGenerated: true;
  status: ImprovementDraftStatus;
  aiText: string;
  editedText: string | null;
  model: string;
  promptVersion: string;
  traceId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const toView = (
  doc: ImprovementDraft & { _id: unknown },
): ImprovementDraftView => ({
  id: String(doc._id),
  assignmentId: String(doc.assignmentId),
  aiGenerated: true,
  status: doc.status,
  aiText: doc.aiText,
  editedText: doc.editedText,
  model: doc.model,
  promptVersion: doc.promptVersion,
  traceId: doc.traceId,
  createdAt: doc.createdAt,
  updatedAt: doc.updatedAt,
});

// Đề có quá nhiều mục: giữ mục được hỏi nhiều, rồi tới mục có tiêu chí hỏng nhiều; thứ tự mục không đổi.
// Xếp trên số đã che, để việc một hàng có mặt không lộ số của nhóm nhỏ (`null` là "có, dưới 5 người").
function mostRelevant(
  rows: ImprovementDraftRequest['rows'],
): ImprovementDraftRequest['rows'] {
  const failRate = ({ criteria }: (typeof rows)[number]) =>
    Math.max(0, ...criteria.map((criterion) => criterion.failRate ?? 0));
  const kept = new Set(
    [...rows]
      .sort(
        (a, b) =>
          (b.questionCount ?? 1) - (a.questionCount ?? 1) ||
          failRate(b) - failRate(a),
      )
      .slice(0, MAX_ROWS),
  );
  return rows.filter((row) => kept.has(row));
}

@Injectable()
export class ImprovementDraftService {
  private readonly logger = new Logger(ImprovementDraftService.name);

  constructor(
    @InjectModel(ImprovementDraft.name)
    private readonly draftModel: Model<ImprovementDraft>,
    @InjectModel(DocumentFile.name)
    private readonly documentModel: Model<DocumentFile>,
    private readonly access: AssignmentAccess,
    private readonly reports: ReportService,
    private readonly ai: AiClientService,
    @Inject(AI_SERVICE_CONFIG) private readonly config: AiServiceConfig,
  ) {}

  // Luôn dựng từ bài đã duyệt; mỗi lần gọi là một nháp mới (D2, D11).
  async create(
    user: AuthUser,
    assignmentId: string,
    requestId: string,
  ): Promise<ImprovementDraftView> {
    const assignment = await this.access.findManageable(user, assignmentId);
    const id = String(assignment._id);
    const outcomes = await this.reports.outcomes(user, id, false);
    const { studentCount } = outcomes.basis;
    if (studentCount < MIN_GROUP_SIZE) {
      throw apiError(
        'class_too_small',
        `Cần ít nhất ${MIN_GROUP_SIZE} bài đã duyệt để tạo gợi ý, hiện có ${studentCount}.`,
      );
    }
    const { view, groups } = await this.reports.bridgeWithGroups(
      user,
      id,
      false,
    );
    const { questionCount, escalationCount } = view.unmapped;
    if (view.rows.length === 0 && questionCount + escalationCount === 0) {
      throw apiError(
        'bridge_empty',
        'Chưa có câu hỏi hay tiêu chí nào gắn với mục đề để tạo gợi ý.',
      );
    }
    const spec = assignment.currentSpecId
      ? await this.documentModel
          .findById(assignment.currentSpecId)
          .select('version')
          .lean()
          .exec()
      : null;
    if (!spec) {
      throw apiError(
        'spec_not_confirmed',
        'Bài tập lớn chưa có đề hiện hành để tạo gợi ý.',
      );
    }

    const table = suppressSmallGroups(view, groups, outcomes);
    const rows = mostRelevant(table.rows);
    const startedAt = Date.now();
    const response = await this.requestDraft(
      {
        requestId,
        assignmentId: id,
        userRef: toUserRef(user.userId, this.config.userRefSecret),
        assignmentTitle: assignment.title,
        specVersion: spec.version,
        policy: {
          protectedIdentifiers: assignment.protectedIdentifiers,
          maxCodeLines: this.config.chatMaxCodeLines,
        },
        ...table,
        rows: rows.map((row) => ({
          ...row,
          title:
            row.title &&
            Array.from(row.title).slice(0, MAX_TITLE_LENGTH).join(''),
        })),
      },
      startedAt,
    );
    const draft = await this.draftModel.create({
      assignmentId: id,
      createdBy: user.userId,
      aiText: response.draft,
      editedText: null,
      status: 'ai_draft',
      model: response.usage.model,
      promptVersion: response.promptVersion,
      traceId: response.traceId,
      sourceSnapshot: {
        rows: rows.length,
        generatedAt: new Date(view.generatedAt),
      },
    });
    this.logger.log(
      `improvement-draft requestId=${requestId} assignmentId=${id} outcome=created ms=${Date.now() - startedAt}`,
    );
    return toView(draft);
  }

  async list(
    user: AuthUser,
    assignmentId: string,
  ): Promise<ImprovementDraftView[]> {
    const assignment = await this.access.findManageable(user, assignmentId);
    const drafts = await this.draftModel
      .find({ assignmentId: String(assignment._id) })
      .sort({ createdAt: -1, _id: -1 })
      .limit(LIST_LIMIT)
      .lean()
      .exec();
    return drafts.map(toView);
  }

  async update(
    user: AuthUser,
    assignmentId: string,
    draftId: string,
    editedText: string,
  ): Promise<ImprovementDraftView> {
    const assignment = await this.access.findManageable(user, assignmentId);
    const draft = isObjectIdOrHexString(draftId)
      ? await this.draftModel
          .findOneAndUpdate(
            { _id: draftId, assignmentId: String(assignment._id) },
            { $set: { editedText, status: 'edited' } },
            { new: true },
          )
          .lean()
          .exec()
      : null;
    if (!draft) throw new NotFoundException('Improvement draft not found');
    return toView(draft);
  }

  private async requestDraft(
    body: ImprovementDraftRequest,
    startedAt: number,
  ): Promise<ImprovementDraftResponse> {
    const { requestId, assignmentId } = body;
    try {
      return await this.ai.createImprovementDraft(body, requestId);
    } catch (error) {
      logAiError(
        this.logger,
        error,
        `improvement-draft requestId=${requestId} assignmentId=${assignmentId} outcome=failed ms=${Date.now() - startedAt}`,
      );
      throw error instanceof AiServiceRejectedError
        ? apiError('upstream_rejected', 'ai-api từ chối yêu cầu')
        : apiError(
            'ai_unavailable',
            'Dịch vụ AI tạm thời không dùng được, thử lại sau',
          );
    }
  }
}
