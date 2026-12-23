import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isObjectIdOrHexString, Model } from 'mongoose';
import { apiError } from 'src/common/api-error';
import { hmacRef } from 'src/common/hmac-ref';
import { quotaDay } from 'src/common/quota-day';
import { SELF_CHECK_CONFIG, SelfCheckConfig } from 'src/config/self-check';
import {
  Assignment,
  AssignmentDocument,
} from 'src/model/schemas/assignment.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import {
  Submission,
  SubmissionFile,
  SubmissionMode,
  SubmissionSource,
  SubmissionStatus,
} from 'src/model/schemas/submission.schema';
import {
  AiClientService,
  AiServiceRejectedError,
} from '../ai/ai-client.service';
import {
  AssessmentJobView,
  AssessmentResult,
  AssessmentSummary,
  JobError,
} from '../ai/ai-contract';
import { logAiError } from '../ai/log-ai-error';
import { AssignmentAccess, AuthUser } from '../assignment/assignment-access';
import { decodeFilename } from '../assignment/spec-version.service';
import { CheckConfigService } from '../check-config/check-config.service';
import { TestGroupService } from '../check-config/test-group.service';
import { FileStorage } from '../storage/file-storage';
import {
  buildAssessmentRequest,
  buildSelfCheckSnapshot,
  contentKeyOf,
  SelfCheckSnapshot,
} from './self-check-snapshot';
import {
  SelfCheckQuotaService,
  SelfCheckTicket,
} from './self-check-quota.service';
import { canonicalJson, sha256Hex } from './snapshot-hash';

export const MAX_SUBMISSION_FILES = 10;

const LIST_LIMIT = 50;
// Mỗi lượt đọc danh sách chỉ gửi lại chừng này bài; bài còn lại chờ lượt đọc sau.
const MAX_RESENDS_PER_READ = 5;
// Danh sách chỉ cần `summary`; `snapshot` phải giữ vì `sync` gửi lại từ nó.
const LIST_FIELDS =
  '-checkResult.tests -checkResult.compile -checkResult.rules';
const MONGO_DUPLICATE_KEY = 11000;

export interface SubmissionView {
  id: string;
  assignmentId: string;
  mode: SubmissionMode;
  source: SubmissionSource;
  status: SubmissionStatus;
  stage: string | null;
  files: { name: string; size: number; sha256: string }[];
  checkResult: AssessmentResult | null;
  error: JobError | null;
  reused: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface SubmissionListItem {
  id: string;
  mode: SubmissionMode;
  source: SubmissionSource;
  status: SubmissionStatus;
  stage: string | null;
  files: { name: string }[];
  summary: AssessmentSummary | null;
  errorCode: string | null;
  createdAt: Date;
}

interface UploadedSource {
  name: string;
  size: number;
  sha256: string;
  data: Buffer;
}

// busboy coi file đúng bằng giới hạn là vượt, nên cộng 1.
export function submitUploadLimits(
  config: Pick<SelfCheckConfig, 'submitFileMaxBytes'>,
) {
  return {
    fileSize: config.submitFileMaxBytes + 1,
    files: MAX_SUBMISSION_FILES,
    fields: 1,
    fieldSize: 64,
  };
}

@Injectable()
export class SubmissionService {
  private readonly logger = new Logger(SubmissionService.name);

  constructor(
    @InjectModel(Submission.name)
    private readonly submissionModel: Model<Submission>,
    @InjectModel(Assignment.name)
    private readonly assignmentModel: Model<AssignmentDocument>,
    @InjectModel(DocumentFile.name)
    private readonly fileModel: Model<DocumentFile>,
    private readonly access: AssignmentAccess,
    private readonly checkConfig: CheckConfigService,
    private readonly testGroups: TestGroupService,
    private readonly quota: SelfCheckQuotaService,
    private readonly storage: FileStorage,
    private readonly ai: AiClientService,
    @Inject(SELF_CHECK_CONFIG) private readonly config: SelfCheckConfig,
  ) {}

  async submitSelfCheck(
    user: AuthUser,
    assignmentId: string,
    mode: unknown,
    files: Express.Multer.File[],
    requestId: string,
  ): Promise<{ view: SubmissionView; reused: boolean }> {
    requireSelfCheckMode(mode);
    const assignment = await this.access.findVisible(user, assignmentId);
    const { ready, submitFiles } = await this.checkConfig.view(assignment);
    if (!ready) {
      throw apiError(
        'self_check_not_configured',
        'Giảng viên chưa cấu hình tự kiểm tra cho bài này',
      );
    }
    const sources = requireSubmitFiles(files, submitFiles);
    const snapshot = await this.takeSnapshot(assignment);
    const snapshotHash = sha256Hex(canonicalJson(snapshot));
    const contentKey = contentKeyOf(sources, snapshotHash);
    // Id lấy từ bản ghi, không từ URL: id viết hoa phải ra cùng khoá.
    const owner = {
      assignmentId: String(assignment._id),
      mode: 'self_check' as const,
      uploadedBy: String(user.userId),
    };
    const dedupeKey = sha256Hex(
      [owner.uploadedBy, owner.assignmentId, owner.mode, contentKey].join(':'),
    );
    // Kèm `owner` để dùng được index: index partial theo dedupeKey không phục vụ câu tìm này.
    const findExisting = () =>
      this.submissionModel.findOne({ ...owner, dedupeKey }).exec();

    const existing = await findExisting();
    if (existing) return { view: toView(existing, true), reused: true };

    const ticket = await this.quota.consume(user);
    const stored: SubmissionFile[] = [];
    let doc: Submission;
    try {
      for (const { name, size, sha256, data } of sources) {
        const storageId = await this.storage.save(name, data, {
          assignmentId: owner.assignmentId,
          kind: 'submission',
        });
        stored.push({ name, size, sha256, storageId });
      }
      doc = await this.submissionModel.create({
        ...owner,
        source: 'student',
        studentRef: hmacRef(
          this.config.studentRefSecret,
          `${owner.assignmentId}:${owner.uploadedBy}`,
        ),
        files: stored,
        snapshot,
        snapshotHash,
        contentKey,
        dedupeKey,
        status: 'queued',
        stage: null,
        checkResult: null,
        error: null,
        jobId: null,
      });
    } catch (error) {
      await this.discardFiles(stored);
      await this.quota.refund(ticket);
      if (!isDedupeConflict(error)) throw error;
      // Thua một request giống hệt chạy song song: trả bài của request đó.
      const winner = await findExisting();
      if (winner) return { view: toView(winner, true), reused: true };
      // Bài thắng đã hỏng và nhả khoá trong lúc đó, nên nội dung này được nộp lại.
      return this.submitSelfCheck(user, assignmentId, mode, files, requestId);
    }

    await this.send(doc, ticket, requestId);
    const fresh = await this.submissionModel.findById(doc._id).exec();
    return { view: toView(fresh ?? doc), reused: false };
  }

  // Người nộp đọc được cả khi bài tập lớn đã đóng; người khác phải quản lý bài, không thì 404.
  async get(
    user: AuthUser,
    submissionId: string,
    requestId: string,
  ): Promise<SubmissionView> {
    const doc = isObjectIdOrHexString(submissionId)
      ? await this.submissionModel.findById(submissionId).exec()
      : null;
    if (!doc || !(await this.canRead(user, doc))) {
      throw new NotFoundException('Submission not found');
    }
    if (!(await this.sync([doc], requestId))) return toView(doc);
    const fresh = await this.submissionModel.findById(doc._id).exec();
    return toView(fresh ?? doc);
  }

  // Người quản lý bài thấy mọi bài nộp, trừ khi `mine`; người khác chỉ thấy bài của mình.
  async list(
    user: AuthUser,
    assignmentId: string,
    mode: unknown,
    requestId: string,
    mine = false,
  ): Promise<SubmissionListItem[]> {
    requireSelfCheckMode(mode);
    const assignment = await this.access.findVisible(user, assignmentId);
    const filter = {
      assignmentId: String(assignment._id),
      mode: 'self_check',
      ...(mine || !this.access.canManage(user, assignment)
        ? { uploadedBy: user.userId }
        : {}),
    };
    const find = () =>
      this.submissionModel
        .find(filter)
        .select(LIST_FIELDS)
        .sort({ createdAt: -1 })
        .limit(LIST_LIMIT)
        .exec();
    let docs = await find();
    if (await this.sync(docs, requestId)) docs = await find();
    return docs.map(toListItem);
  }

  private async canRead(user: AuthUser, doc: Submission): Promise<boolean> {
    if (String(doc.uploadedBy) === String(user.userId)) return true;
    const assignment = await this.assignmentModel
      .findById(doc.assignmentId)
      .exec();
    return !!assignment && this.access.canManage(user, assignment);
  }

  private async takeSnapshot(
    assignment: Assignment,
  ): Promise<SelfCheckSnapshot> {
    const starter = assignment.currentStarterId
      ? await this.fileModel.findById(assignment.currentStarterId).exec()
      : null;
    const groups = await this.testGroups.publicGroups(
      String(assignment['_id']),
    );
    return buildSelfCheckSnapshot(assignment, starter, groups);
  }

  private async discardFiles(files: SubmissionFile[]): Promise<void> {
    for (const { storageId } of files) {
      await this.storage.delete(storageId).catch((error) => {
        this.logger.warn(
          `Không xoá được file GridFS mồ côi storageId=${storageId}: ${error.message}`,
        );
      });
    }
  }

  // ---- theo dõi trạng thái: kéo từ ai-api khi có người đọc, không cron -----

  // Trả true nếu có bài đang chờ (có thể đã đổi trong DB, cần đọc lại).
  private async sync(docs: Submission[], requestId: string): Promise<boolean> {
    const pending = docs.filter(
      (doc) => doc.status === 'queued' || doc.status === 'running',
    );
    if (pending.length === 0) return false;

    // Kéo kết quả trước: một bài không gửi được không được che kết quả đã có của bài khác.
    // ai-api đang không dùng được thì dừng: gọi tiếp chỉ bắt người đọc chờ thêm.
    const withJob = pending.filter((doc) => doc.jobId);
    if (withJob.length > 0 && !(await this.pullJobs(withJob, requestId))) {
      return true;
    }
    const unsent = pending.filter((doc) => !doc.jobId);
    for (const doc of unsent.slice(0, MAX_RESENDS_PER_READ)) {
      if (!(await this.send(doc, ticketOf(doc), requestId))) return true;
    }
    return true;
  }

  // Trả false khi ai-api không dùng được (bài giữ dữ liệu đang có, không 500).
  private async pullJobs(
    docs: Submission[],
    requestId: string,
  ): Promise<boolean> {
    let jobs: AssessmentJobView[];
    try {
      jobs = await this.ai.queryAssessmentJobs(
        docs.map((doc) => doc.jobId),
        requestId,
      );
    } catch (error) {
      logAiError(this.logger, error, `requestId=${requestId} jobs/query`);
      return error instanceof AiServiceRejectedError;
    }
    const byId = new Map(jobs.map((job) => [job.jobId, job]));
    for (const doc of docs) {
      const job = byId.get(doc.jobId);
      if (!job) {
        await this.failLost(doc, 'job_missing', requestId);
      } else if (job.submissionId !== String(doc._id)) {
        await this.failLost(doc, 'job_of_other_submission', requestId);
      } else if (job.status === 'succeeded' && !job.result) {
        await this.failLost(doc, 'result_missing', requestId);
      } else {
        await this.applyJob(doc, job, requestId);
      }
    }
    return true;
  }

  // ai-api trả lời được nhưng không còn kết quả cho bài này: chờ thêm cũng vô ích.
  private async failLost(
    doc: Submission,
    reason: string,
    requestId: string,
  ): Promise<void> {
    const failed = await this.failAndRefund(
      { _id: doc._id, status: doc.status },
      'Kết quả của lượt kiểm tra này đã bị mất, hãy nộp lại bài',
      ticketOf(doc),
    );
    if (failed) {
      this.logger.warn(
        `self_check_lost reason=${reason} requestId=${requestId} submissionId=${doc._id} jobId=${doc.jobId}`,
      );
    }
  }

  // Bài hỏng không do người nộp: nhả nội dung và hoàn lượt. `filter` phải chứa trạng thái cũ
  // để chỉ một request đổi được bài, nên lượt được hoàn đúng một lần.
  private async failAndRefund(
    filter: { _id: unknown; status: SubmissionStatus; jobId?: null },
    message: string,
    ticket: SelfCheckTicket | null,
  ): Promise<boolean> {
    const { modifiedCount } = await this.submissionModel
      .updateOne(filter, {
        $set: {
          status: 'failed',
          error: { code: 'internal_error', message },
          dedupeKey: null,
        },
      })
      .exec();
    if (modifiedCount !== 1) return false;
    await this.quota.refund(ticket);
    return true;
  }

  // Ánh xạ job (C4) sang bài nộp (C9); chỉ ghi khi trạng thái cũ còn nguyên.
  private async applyJob(
    doc: Submission,
    job: AssessmentJobView,
    requestId: string,
  ): Promise<void> {
    let set: Partial<Submission>;
    if (job.status === 'queued' || job.status === 'running') {
      if (job.status === doc.status && job.stage === doc.stage) return;
      set = { status: job.status, stage: job.stage };
    } else if (job.status === 'succeeded') {
      set = { status: 'done', stage: 'done', checkResult: job.result };
    } else if (job.status === 'failed') {
      set = {
        status: 'failed',
        stage: job.stage,
        error: {
          code: job.error?.code ?? 'internal_error',
          message: job.error?.message ?? '',
        },
        dedupeKey: null,
      };
    } else {
      // Hợp đồng có thể thêm trạng thái: bài tiếp tục chờ.
      this.logger.warn(
        `self_check_unknown_job_status status=${JSON.stringify(job.status)} requestId=${requestId} submissionId=${doc._id} jobId=${doc.jobId}`,
      );
      return;
    }
    await this.submissionModel
      .updateOne({ _id: doc._id, status: doc.status }, { $set: set })
      .exec();
  }

  // Gửi bài chưa có job; trả false khi ai-api không dùng được (bài giữ `queued`). Bị từ chối thì
  // bài hỏng và lượt được hoàn, đúng một lần dù nhiều request cùng gửi.
  private async send(
    doc: Submission,
    ticket: SelfCheckTicket | null,
    requestId: string,
  ): Promise<boolean> {
    const unsent = { _id: doc._id, status: 'queued' as const, jobId: null };
    try {
      const { jobId } = await this.ai.createAssessment(
        buildAssessmentRequest(doc),
        requestId,
      );
      await this.submissionModel.updateOne(unsent, { $set: { jobId } }).exec();
      return true;
    } catch (error) {
      logAiError(
        this.logger,
        error,
        `requestId=${requestId} submissionId=${doc._id}`,
      );
      if (!(error instanceof AiServiceRejectedError)) return false;
      await this.failAndRefund(
        unsent,
        `ai-api từ chối yêu cầu kiểm tra (${error.status} ${error.code})`,
        ticket,
      );
      return true;
    }
  }
}

function requireSelfCheckMode(mode: unknown): void {
  if (mode !== 'self_check') {
    throw apiError('invalid_mode', 'Chỉ hỗ trợ mode=self_check');
  }
}

// Lượt của ngày nộp, không phải ngày đọc.
function ticketOf(doc: Submission): SelfCheckTicket {
  const { createdAt } = doc as Submission & { createdAt: Date };
  return { userId: String(doc.uploadedBy), day: quotaDay(createdAt).day };
}

const isDedupeConflict = (error: {
  code?: number;
  keyPattern?: Record<string, unknown>;
}) => error.code === MONGO_DUPLICATE_KEY && !!error.keyPattern?.dedupeKey;

// Đúng các file phải nộp, mỗi file một lần, không file rỗng.
function requireSubmitFiles(
  files: Express.Multer.File[],
  submitFiles: string[],
): UploadedSource[] {
  const uploads = files.map((file) => ({
    name: decodeFilename(file.originalname),
    data: file.buffer,
  }));
  const names = uploads.map((file) => file.name);

  const unexpected = names.find((name) => !submitFiles.includes(name));
  if (unexpected !== undefined) {
    throw apiError(
      'unexpected_file',
      `File "${unexpected}" không nằm trong danh sách phải nộp: ${submitFiles.join(', ')}`,
    );
  }
  const duplicate = names.find((name, i) => names.indexOf(name) !== i);
  if (duplicate !== undefined) {
    throw apiError('duplicate_file', `File "${duplicate}" bị gửi hai lần`);
  }
  const empty = uploads.find((file) => file.data.length === 0);
  if (empty) throw apiError('empty_file', `File "${empty.name}" rỗng`);
  const missing = submitFiles.filter((name) => !names.includes(name));
  if (missing.length > 0) {
    throw apiError('missing_files', `Thiếu file: ${missing.join(', ')}`);
  }
  return uploads.map(({ name, data }) => ({
    name,
    size: data.length,
    sha256: sha256Hex(data),
    data,
  }));
}

function toListItem(doc: Submission): SubmissionListItem {
  return {
    id: String(doc._id),
    mode: doc.mode,
    source: doc.source,
    status: doc.status,
    stage: doc.stage,
    files: doc.files.map(({ name }) => ({ name })),
    summary: doc.checkResult?.summary ?? null,
    errorCode: doc.error?.code ?? null,
    createdAt: (doc as Submission & { createdAt: Date }).createdAt,
  };
}

function toView(doc: Submission, reused = false): SubmissionView {
  const { createdAt, updatedAt } = doc as Submission & {
    createdAt: Date;
    updatedAt: Date;
  };
  return {
    id: String(doc._id),
    assignmentId: String(doc.assignmentId),
    mode: doc.mode,
    source: doc.source,
    status: doc.status,
    stage: doc.stage,
    files: doc.files.map(({ name, size, sha256 }) => ({ name, size, sha256 })),
    checkResult: doc.checkResult,
    error: doc.error
      ? { code: doc.error.code, message: doc.error.message }
      : null,
    reused,
    createdAt,
    updatedAt,
  };
}
