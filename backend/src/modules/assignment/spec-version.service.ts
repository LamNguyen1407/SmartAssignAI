import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isObjectIdOrHexString } from 'mongoose';
import { apiError } from 'src/common/api-error';
import { AiServiceConfig } from 'src/config/ai-service';
import { ConfirmSpecDto } from 'src/model/dtos/assignment/confirmSpec.dto';
import { ReembedSpecDto } from 'src/model/dtos/assignment/reembedSpec.dto';
import { UploadSpecDto } from 'src/model/dtos/assignment/uploadSpec.dto';
import {
  Assignment,
  AssignmentDocument,
} from 'src/model/schemas/assignment.schema';
import {
  ChatSession,
  ChatSessionDocument,
} from 'src/model/schemas/chatSession.schema';
import { Course, CourseDocument } from 'src/model/schemas/course.schema';
import {
  ChangeSummary,
  DocumentFile,
  SpecFormat,
} from 'src/model/schemas/document.schema';
import {
  AiClientService,
  AiServiceRejectedError,
} from '../ai/ai-client.service';
import {
  JobView,
  ReembedResponse,
  SpecIngestionRequest,
} from '../ai/ai-contract';
import { logAiError } from '../ai/log-ai-error';
import { NotificationService } from '../notification/notification.service';
import { FileStorage } from '../storage/file-storage';
import { AuthUser } from './assignment-access';
import { AssignmentService } from './assignment.service';
import { SpecVersionDiffView, toSpecVersionDiffView } from './spec-diff-view';
import { detectSpecFormat } from './spec-format';
import { cleanSuggestedOutcomes } from './suggested-outcomes';

const MIMETYPES: Record<SpecFormat, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  md: 'text/markdown',
  txt: 'text/plain',
};

// Lỗi tạm thời của ai-api: giảng viên được bấm "Thử lại" (E14). Lỗi của chính file thì không.
const RETRYABLE_ERRORS = new Set([
  'provider_unavailable',
  'attempts_exhausted',
  'internal_error',
]);

// Số chunk tối đa của một lần nhúng lại, để một request không vượt hạn chờ.
const REEMBED_LIMIT = 200;

const truncate = (text: string, max: number) =>
  Array.from(text).slice(0, max).join('');

// multer giải mã tên file theo latin1;
// trình duyệt gửi UTF-8 nên tên tiếng Việt thành mojibake. `defParamCharset` bị bỏ qua.
export function decodeFilename(name: string): string {
  if (/[^\u0000-ÿ]/.test(name)) return name;
  const decoded = Buffer.from(name, 'latin1').toString('utf8');
  return decoded.includes('�') ? name : decoded;
}

export function specUploadLimits(
  config: Pick<AiServiceConfig, 'specMaxBytes'>,
) {
  return {
    fileSize: config.specMaxBytes,
    files: 1,
    fields: 2,
    fieldSize: 1024,
    // Xem `zipUploadLimits`.
    fieldNestingDepth: 0,
  };
}

// Giới hạn độ dài của K2 đếm theo code point (cùng cách với `max_length` của Pydantic).
export function buildIngestionRequest(
  doc: {
    documentId: string;
    assignmentId: string;
    courseId: string;
    storageId: string;
    version: number;
    format: SpecFormat;
    filename: string;
    language: string;
    previousDocumentId?: string;
  },
  ctx: { courseName: string; assignmentTitle: string },
): SpecIngestionRequest {
  return {
    kind: 'spec',
    documentId: doc.documentId,
    assignmentId: doc.assignmentId,
    courseId: doc.courseId,
    storageId: doc.storageId,
    version: doc.version,
    format: doc.format,
    filename: truncate(doc.filename, 255),
    language: doc.language as 'vi' | 'en',
    context: {
      courseName: truncate(ctx.courseName, 200),
      assignmentTitle: truncate(ctx.assignmentTitle, 200),
    },
    ...(doc.previousDocumentId
      ? { previousDocumentId: doc.previousDocumentId }
      : {}),
  };
}

export interface SpecVersionView {
  documentId: string;
  version: number;
  format: string;
  filename: string;
  size: number;
  language: string;
  ingestStatus: string;
  ingestError: { code: string; message: string } | null;
  ingestWarnings: { code: string; count: number | null }[];
  ingestSummary: {
    unitCount: number;
    specTokens: number;
    tokenEstimate: string;
    outline: {
      ref: string;
      page: number | null;
      sectionPath: string[];
      sectionNo: string | null;
    }[];
    suggestedProtectedIdentifiers: string[];
  } | null;
  isCurrent: boolean;
  createdAt: Date;
}

type SendResult =
  | { kind: 'sent'; jobId: string }
  | { kind: 'rejected' }
  | { kind: 'unavailable' };

interface IngestContext {
  courseName: string;
  assignmentTitle: string;
}

@Injectable()
export class SpecVersionService {
  private readonly logger = new Logger(SpecVersionService.name);

  constructor(
    @InjectModel(Assignment.name)
    private readonly assignmentModel: Model<AssignmentDocument>,
    @InjectModel(Course.name)
    private readonly courseModel: Model<CourseDocument>,
    @InjectModel(DocumentFile.name)
    private readonly fileModel: Model<DocumentFile>,
    @InjectModel(ChatSession.name)
    private readonly sessionModel: Model<ChatSessionDocument>,
    private readonly storage: FileStorage,
    private readonly ai: AiClientService,
    private readonly assignments: AssignmentService,
    private readonly notifications: NotificationService,
  ) {}

  // Lọc theo assignmentId và kind: documentId của bài khác (hay không phải đề) → 404 (IDOR).
  async findSpecVersion(
    assignmentId: string,
    documentId: string,
  ): Promise<DocumentFile> {
    const doc = isObjectIdOrHexString(documentId)
      ? await this.fileModel
          .findOne({ _id: documentId, assignmentId, kind: 'spec' })
          .exec()
      : null;
    if (!doc) throw new NotFoundException('Spec version not found');
    return doc;
  }

  async upload(
    user: AuthUser,
    assignment: AssignmentDocument,
    file: Express.Multer.File | undefined,
    dto: UploadSpecDto,
    requestId: string,
  ): Promise<SpecVersionView> {
    if (!file) throw new BadRequestException('Thiếu file đề (field "file")');
    const filename = decodeFilename(file.originalname);
    const format = detectSpecFormat(filename, file.buffer);
    if (!format) {
      throw apiError(
        'unsupported_format',
        'Chỉ nhận .pdf, .docx, .md, .txt và nội dung phải khớp với đuôi file',
      );
    }

    // $inc nguyên tử: hai lần tải đồng thời nhận hai số phiên bản khác nhau.
    const bumped = await this.assignmentModel
      .findOneAndUpdate(
        { _id: assignment._id },
        { $inc: { specVersionSeq: 1 } },
        { new: true },
      )
      .exec();
    if (!bumped) throw new NotFoundException('Assignment not found');
    const version = bumped.specVersionSeq;

    const storageId = await this.storage.save(filename, file.buffer, {
      assignmentId: String(assignment._id),
      version: String(version),
    });
    let doc: DocumentFile;
    try {
      doc = await this.fileModel.create({
        courseId: assignment.courseId,
        filename,
        url: '',
        mimetype: MIMETYPES[format],
        size: file.size,
        userId: user.userId,
        assignmentId: String(assignment._id),
        kind: 'spec',
        format,
        version,
        language: dto.language ?? 'vi',
        storageId,
        ingestStatus: 'queued',
        previousDocumentId: assignment.currentSpecId ?? undefined,
      });
    } catch (error) {
      await this.storage.delete(storageId).catch(() => {
        this.logger.warn(
          `Không xoá được file GridFS mồ côi storageId=${storageId}`,
        );
      });
      throw error;
    }

    const ctx = await this.context(assignment);
    await this.submitNew(doc, assignment, ctx, requestId);
    const fresh = await this.fileModel.findById(doc._id).exec();
    return this.toView(fresh ?? doc, assignment);
  }

  async list(
    assignment: AssignmentDocument,
    requestId: string,
  ): Promise<SpecVersionView[]> {
    const find = () =>
      this.fileModel
        .find({ assignmentId: String(assignment._id), kind: 'spec' })
        .select('-versionDiff') // có thể tới hàng trăm KB, danh sách không dùng
        .sort({ version: -1 })
        .exec();
    let docs = await find();
    if (await this.syncIngestion(assignment, docs, requestId)) {
      docs = await find();
    }
    return docs.map((doc) => this.toView(doc, assignment));
  }

  async get(
    assignment: AssignmentDocument,
    documentId: string,
    requestId: string,
  ): Promise<SpecVersionView & { protectedIdentifiers: string[] }> {
    let doc = await this.findSpecVersion(String(assignment._id), documentId);
    if (await this.syncIngestion(assignment, [doc], requestId)) {
      doc = await this.findSpecVersion(String(assignment._id), documentId);
    }
    return {
      ...this.toView(doc, assignment),
      // Danh sách đang áp dụng của bài, không phải của riêng phiên bản (K7).
      protectedIdentifiers: [...assignment.protectedIdentifiers],
    };
  }

  async diff(
    assignment: AssignmentDocument,
    documentId: string,
    requestId: string,
  ): Promise<SpecVersionDiffView> {
    const assignmentId = String(assignment._id);
    let doc = await this.findSpecVersion(assignmentId, documentId);
    if (await this.syncIngestion(assignment, [doc], requestId)) {
      doc = await this.findSpecVersion(assignmentId, documentId);
    }
    const previous = doc.previousDocumentId
      ? await this.fileModel
          .findOne({ _id: doc.previousDocumentId, assignmentId, kind: 'spec' })
          .exec()
      : null;
    return toSpecVersionDiffView(doc, previous);
  }

  // Thứ tự (D4): lưu tóm tắt, đánh dấu cần báo, đổi bản hiện hành, báo sinh viên. Đề mới
  // không bao giờ hiện ra mà thiếu tóm tắt đã xác nhận; bước nào hỏng thì xác nhận lại làm nốt.
  async confirm(
    assignment: AssignmentDocument,
    documentId: string,
    dto: ConfirmSpecDto,
    user: AuthUser,
    requestId: string,
  ) {
    const doc = await this.findSpecVersion(String(assignment._id), documentId);
    if (dto.withdrawChangeSummary) {
      if (dto.changeSummary) {
        throw new BadRequestException(
          'Không thể vừa rút vừa xác nhận tóm tắt trong một lần gửi',
        );
      }
      await this.withdrawSummary(doc);
      return this.assignments.toViewWithCourse(assignment);
    }
    if (doc.ingestStatus !== 'ready') {
      throw apiError(
        'spec_not_ready',
        'Phiên bản đề chưa nạp xong nên chưa thể xác nhận',
      );
    }
    if (dto.changeSummary) {
      doc.changeSummary = await this.saveSummary(doc, dto.changeSummary, user);
    }
    if (
      assignment.currentSpecId &&
      String(assignment.currentSpecId) !== documentId
    ) {
      doc.noticeDueSince = new Date();
      await this.fileModel
        .updateOne(
          { _id: doc._id },
          { $set: { noticeDueSince: doc.noticeDueSince } },
        )
        .exec();
    }
    const updated = await this.assignmentModel
      .findOneAndUpdate(
        { _id: assignment._id, deletingSpecIds: { $ne: doc._id } },
        {
          $set: {
            currentSpecId: doc._id,
            protectedIdentifiers: dto.protectedIdentifiers,
          },
        },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw apiError(
        'spec_deleting',
        'Phiên bản đề này đang bị xoá nên không xác nhận được nữa',
      );
    }
    // Bài đang ẩn: giữ dấu, lúc mở lại sẽ báo (`announceOnOpen`).
    if (doc.noticeDueSince && updated.status === 'open') {
      await this.notifyStudents(doc, requestId);
    }
    return this.assignments.toViewWithCourse(updated);
  }

  // Bài vừa mở: gửi thông báo còn nợ của đề hiện hành (C12). Đề trùng với lần mở trước (đổi
  // A → B → A lúc bài ẩn) thì sinh viên không thấy gì đổi, chỉ xoá dấu. Bài đã mở rồi nên lỗi ở
  // đây chỉ ghi log; dấu còn nguyên thì lần mở hay lần xác nhận sau gửi nốt.
  async announceOnOpen(
    { _id }: Pick<AssignmentDocument, '_id'>,
    requestId: string,
  ): Promise<void> {
    try {
      // Đọc lại: bản của request là bản trước khi mở.
      const assignment = await this.assignmentModel.findById(_id).exec();
      if (assignment?.status !== 'open') return;
      const { currentSpecId, lastOpenSpecId } = assignment;
      const doc = await this.fileModel.findById(currentSpecId).exec();
      if (doc?.noticeDueSince) {
        if (lastOpenSpecId && String(lastOpenSpecId) === String(doc._id)) {
          await this.clearNoticeDue(doc);
        } else {
          await this.notifyStudents(doc, requestId);
        }
      }
      if (lastOpenSpecId) {
        await this.assignmentModel
          .updateOne(
            { _id, status: 'open', lastOpenSpecId },
            { $set: { lastOpenSpecId: null } },
          )
          .exec();
      }
    } catch (error) {
      this.logger.error(
        `spec_reopen_announce_failed ${(error as Error).name} requestId=${requestId} assignmentId=${_id}`,
      );
    }
  }

  // `source` là 'llm' chỉ khi giảng viên giữ nguyên chữ của nháp (D7).
  private async saveSummary(
    doc: DocumentFile,
    text: string,
    user: AuthUser,
  ): Promise<ChangeSummary> {
    const old = doc.changeSummary;
    const summary: ChangeSummary = {
      text,
      source: old?.text.trim() === text ? old.source : 'lecturer',
      status: 'confirmed',
      ...(old?.model ? { model: old.model } : {}),
      confirmedBy: user.userId,
      confirmedAt: new Date(),
    };
    await this.fileModel
      .updateOne({ _id: doc._id }, { $set: { changeSummary: summary } })
      .exec();
    return summary;
  }

  // Đưa tóm tắt về nháp, giữ chữ, và bỏ nó khỏi thông báo đã gửi (J4). Không đụng tới đề hiện
  // hành. Luôn dọn thông báo: lần rút trước có thể hỏng giữa hai bước.
  private async withdrawSummary(doc: DocumentFile): Promise<void> {
    await this.fileModel
      .updateOne(
        { _id: doc._id, 'changeSummary.status': 'confirmed' },
        {
          $set: { 'changeSummary.status': 'draft' },
          $unset: {
            'changeSummary.confirmedBy': 1,
            'changeSummary.confirmedAt': 1,
          },
        },
      )
      .exec();
    await this.notifications.clearSummary(String(doc._id));
  }

  // Báo cho mọi người có phiên chat của bài từ trước khi đề đổi (D4), rồi xoá dấu. Lỗi thì
  // dấu còn nguyên và xác nhận lại gửi nốt; unique index của thông báo chặn bản trùng.
  // Đề đã đổi rồi nên lỗi ở đây chỉ ghi log.
  private async notifyStudents(
    doc: DocumentFile,
    requestId: string,
  ): Promise<void> {
    const assignmentId = String(doc.assignmentId);
    const documentId = String(doc._id);
    try {
      const sessions = await this.sessionModel
        .find({ assignmentId, createdAt: { $lte: doc.noticeDueSince } })
        .select('userId')
        .exec();
      await this.notifications.notifyMany(
        sessions.map((s) => String(s.userId)),
        {
          kind: 'spec_updated',
          assignmentId,
          subjectId: documentId,
          payload: {
            documentId,
            version: doc.version,
            changeSummary:
              doc.changeSummary?.status === 'confirmed'
                ? doc.changeSummary.text
                : null,
          },
        },
      );
      // Tóm tắt bị rút ngay trước khi chèn thì `withdrawSummary` chưa thấy các thông báo này.
      const now = await this.fileModel
        .findById(doc._id)
        .select('changeSummary')
        .exec();
      if (now?.changeSummary?.status !== 'confirmed') {
        await this.notifications.clearSummary(documentId);
      }
      await this.clearNoticeDue(doc);
    } catch (error) {
      this.logger.error(
        `spec_update_notify_failed ${(error as Error).name} requestId=${requestId} documentId=${documentId}`,
      );
    }
  }

  // So cả giá trị: không xoá dấu của một lần đổi đề mới hơn.
  private async clearNoticeDue({
    _id,
    noticeDueSince,
  }: DocumentFile): Promise<void> {
    await this.fileModel
      .updateOne({ _id, noticeDueSince }, { $set: { noticeDueSince: null } })
      .exec();
  }

  async retry(
    assignment: AssignmentDocument,
    documentId: string,
    requestId: string,
  ): Promise<SpecVersionView> {
    const doc = await this.findSpecVersion(String(assignment._id), documentId);
    if (
      doc.ingestStatus !== 'failed' ||
      !RETRYABLE_ERRORS.has(doc.ingestError?.code)
    ) {
      throw apiError(
        'spec_not_retryable',
        'Lỗi này thuộc về chính file đề, hãy tải một bản khác',
      );
    }
    const ctx = await this.context(assignment);
    const result = await this.send(doc, assignment, ctx, requestId);
    if (result.kind === 'unavailable') {
      throw apiError(
        'ai_unavailable',
        'Dịch vụ AI tạm thời không dùng được, thử lại sau',
      );
    }
    if (result.kind === 'sent') {
      await this.fileModel
        .updateOne(
          { _id: doc._id, ingestStatus: 'failed' },
          {
            $set: {
              ingestStatus: 'queued',
              ingestError: null,
              ingestJobId: result.jobId,
            },
          },
        )
        .exec();
    }
    const fresh = await this.findSpecVersion(
      String(assignment._id),
      documentId,
    );
    return this.toView(fresh, assignment);
  }

  // Nhúng lại chữ đã lưu theo công thức mới (C19); không ghi gì vào MongoDB của backend nên đề
  // hiện hành, tóm tắt và thông báo giữ nguyên. Một lần gọi ai-api; `remaining > 0` thì bên gọi
  // gọi tiếp.
  async reembed(
    assignment: AssignmentDocument,
    documentId: string,
    dto: ReembedSpecDto,
    requestId: string,
  ): Promise<ReembedResponse> {
    const doc = await this.findSpecVersion(String(assignment._id), documentId);
    if (doc.ingestStatus !== 'ready') {
      throw apiError(
        'spec_not_ready',
        'Phiên bản đề chưa nạp xong nên chưa thể nhúng lại',
      );
    }
    try {
      return await this.ai.reembedDocument(
        String(doc._id),
        { dryRun: dto.dryRun ?? true, limit: REEMBED_LIMIT },
        requestId,
      );
    } catch (error) {
      logAiError(
        this.logger,
        error,
        `reembed requestId=${requestId} documentId=${doc._id}`,
      );
      if (!(error instanceof AiServiceRejectedError)) {
        throw apiError(
          'ai_unavailable',
          'Dịch vụ AI tạm thời không dùng được, thử lại sau',
        );
      }
      throw apiError(
        'upstream_rejected',
        error.code === 'document_not_found'
          ? 'ai-api không có dữ liệu của phiên bản này, hãy tải lại file đề'
          : 'ai-api từ chối yêu cầu',
      );
    }
  }

  async remove(
    assignment: AssignmentDocument,
    documentId: string,
    requestId: string,
  ): Promise<void> {
    const doc = await this.findSpecVersion(String(assignment._id), documentId);
    const marked = await this.assignmentModel
      .updateOne(
        { _id: assignment._id, currentSpecId: { $ne: doc._id } },
        { $addToSet: { deletingSpecIds: doc._id } },
      )
      .exec();
    if (marked.matchedCount === 0) {
      throw apiError(
        'spec_is_current',
        'Đây là phiên bản đang áp dụng, hãy xác nhận một phiên bản khác trước',
      );
    }
    // ai-api trước: DELETE idempotent, nên lỗi giữa chừng thì bấm xoá lại được.
    try {
      await this.ai.deleteDocument(String(doc._id), requestId);
    } catch (error) {
      logAiError(
        this.logger,
        error,
        `requestId=${requestId} documentId=${doc._id}`,
      );
      throw apiError(
        'ai_unavailable',
        'Dịch vụ AI tạm thời không dùng được, chưa xoá xong, hãy xoá lại sau',
      );
    }
    if (doc.storageId) await this.storage.delete(doc.storageId);
    await this.fileModel.findByIdAndDelete(doc._id).exec();
  }

  // ---- gửi job nạp -------------------------------------------------------

  private async context(assignment: Assignment): Promise<IngestContext> {
    const course = await this.courseModel.findById(assignment.courseId).exec();
    return {
      courseName: course?.name ?? 'Không rõ',
      assignmentTitle: assignment.title,
    };
  }

  // Gửi job; mọi lỗi của ai-api đã được log và phân loại, lỗi lạ thì ném tiếp.
  private async send(
    doc: DocumentFile,
    assignment: Assignment,
    ctx: IngestContext,
    requestId: string,
  ): Promise<SendResult> {
    try {
      const { jobId } = await this.ai.createIngestion(
        buildIngestionRequest(
          {
            documentId: String(doc._id),
            assignmentId: String(assignment['_id']),
            courseId: String(doc.courseId),
            storageId: doc.storageId,
            version: doc.version,
            format: doc.format,
            filename: doc.filename,
            language: doc.language,
            previousDocumentId: doc.previousDocumentId
              ? String(doc.previousDocumentId)
              : undefined,
          },
          ctx,
        ),
        requestId,
      );
      return { kind: 'sent', jobId };
    } catch (error) {
      logAiError(
        this.logger,
        error,
        `requestId=${requestId} documentId=${doc._id}`,
      );
      if (error instanceof AiServiceRejectedError) {
        await this.fileModel
          .updateOne(
            { _id: doc._id },
            {
              $set: {
                ingestStatus: 'failed',
                ingestError: {
                  code: 'internal_error',
                  message: `ai-api từ chối yêu cầu nạp (${error.status} ${error.code})`,
                },
              },
            },
          )
          .exec();
        return { kind: 'rejected' };
      }
      return { kind: 'unavailable' };
    }
  }

  // Bản `queued` chưa có job: gửi (lần đầu lúc tải lên, hoặc gửi lại ở E4).
  private async submitNew(
    doc: DocumentFile,
    assignment: Assignment,
    ctx: IngestContext,
    requestId: string,
  ): Promise<void> {
    const result = await this.send(doc, assignment, ctx, requestId);
    if (result.kind === 'sent') {
      await this.fileModel
        .updateOne(
          { _id: doc._id, ingestStatus: 'queued' },
          { $set: { ingestJobId: result.jobId } },
        )
        .exec();
    }
  }

  // ---- theo dõi trạng thái (E4): kéo từ ai-api khi dashboard đọc --------

  // Trả true nếu có bản đang chờ (có thể đã đổi trong DB, cần đọc lại).
  private async syncIngestion(
    assignment: AssignmentDocument,
    docs: DocumentFile[],
    requestId: string,
  ): Promise<boolean> {
    const pending = docs.filter(
      (d) => d.ingestStatus === 'queued' || d.ingestStatus === 'running',
    );
    if (pending.length === 0) return false;

    const withJob = pending.filter((d) => d.ingestJobId);
    const withoutJob = pending.filter(
      (d) => !d.ingestJobId && d.ingestStatus === 'queued',
    );
    if (withoutJob.length > 0) {
      const ctx = await this.context(assignment);
      for (const doc of withoutJob) {
        await this.submitNew(doc, assignment, ctx, requestId);
      }
    }
    if (withJob.length === 0) return true;

    let jobs: JobView[];
    try {
      jobs = await this.ai.queryJobs(
        withJob.map((d) => d.ingestJobId),
        requestId,
      );
    } catch (error) {
      logAiError(this.logger, error, `requestId=${requestId} jobs/query`);
      return true; // trả dữ liệu đang có, không 500
    }
    const byId = new Map(jobs.map((j) => [j.jobId, j]));
    for (const doc of withJob) {
      const job = byId.get(doc.ingestJobId);
      if (job && (!job.documentId || job.documentId === String(doc._id))) {
        await this.applyJob(doc, job);
      }
    }
    return true;
  }

  // Ánh xạ job (K3) sang phiên bản đề (K7); chỉ ghi khi trạng thái cũ còn nguyên.
  private async applyJob(doc: DocumentFile, job: JobView): Promise<void> {
    const from = doc.ingestStatus;
    let set: Record<string, unknown>;
    if (job.status === 'queued' || job.status === 'running') {
      if (job.status === from) return;
      set = { ingestStatus: job.status };
    } else if (job.status === 'succeeded') {
      const result = job.result;
      if (!result) return;
      const suggested = cleanSuggestedOutcomes(result.suggestions?.outcomes);
      if (suggested.malformed + suggested.overLimit > 0) {
        this.logger.warn(
          `Bỏ gợi ý chuẩn đầu ra documentId=${doc._id} malformed=${suggested.malformed} over_limit=${suggested.overLimit}`,
        );
      }
      set = {
        ingestStatus: 'ready',
        ingestError: null,
        ingestWarnings: (result.warnings ?? []).map((w) => ({
          code: w.code,
          count: w.count,
        })),
        ingestSummary: {
          unitCount: result.unitCount,
          specTokens: result.specTokens,
          tokenEstimate: result.tokenEstimate,
          outline: (result.outline ?? []).map((o) => ({
            ref: o.ref,
            page: o.page,
            sectionPath: [...o.sectionPath],
            sectionNo: o.sectionNo,
          })),
          suggestedProtectedIdentifiers:
            result.suggestions?.protectedIdentifiers ?? [],
          suggestedOutcomes: suggested.outcomes,
        },
        versionDiff: result.versionDiff ?? null,
        ...(result.changeSummaryDraft
          ? {
              changeSummary: {
                text: result.changeSummaryDraft.text,
                source: 'llm',
                status: 'draft',
                model: result.changeSummaryDraft.model,
              },
            }
          : {}),
      };
    } else if (job.status === 'failed') {
      set = {
        ingestStatus: 'failed',
        ingestError: {
          code: job.error?.code ?? 'internal_error',
          message: job.error?.message ?? '',
        },
      };
    } else {
      return;
    }
    await this.fileModel
      .updateOne({ _id: doc._id, ingestStatus: from }, { $set: set })
      .exec();
  }

  private toView(doc: DocumentFile, assignment: Assignment): SpecVersionView {
    const summary = doc.ingestSummary;
    return {
      documentId: String(doc._id),
      version: doc.version,
      format: doc.format,
      filename: doc.filename,
      size: doc.size,
      language: doc.language,
      ingestStatus: doc.ingestStatus,
      ingestError: doc.ingestError
        ? { code: doc.ingestError.code, message: doc.ingestError.message }
        : null,
      ingestWarnings: (doc.ingestWarnings ?? []).map((w) => ({
        code: w.code,
        count: w.count,
      })),
      ingestSummary: summary
        ? {
            unitCount: summary.unitCount,
            specTokens: summary.specTokens,
            tokenEstimate: summary.tokenEstimate,
            outline: (summary.outline ?? []).map((o) => ({
              ref: o.ref,
              page: o.page,
              sectionPath: [...o.sectionPath],
              sectionNo: o.sectionNo,
            })),
            suggestedProtectedIdentifiers: [
              ...(summary.suggestedProtectedIdentifiers ?? []),
            ],
          }
        : null,
      isCurrent:
        !!assignment.currentSpecId &&
        String(assignment.currentSpecId) === String(doc._id),
      createdAt: (doc as DocumentFile & { createdAt: Date }).createdAt,
    };
  }
}
