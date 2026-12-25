import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isObjectIdOrHexString, Model } from 'mongoose';
import { apiError } from 'src/common/api-error';
import { hmacRef } from 'src/common/hmac-ref';
import { quotaDay } from 'src/common/quota-day';
import { SELF_CHECK_CONFIG, SelfCheckConfig } from 'src/config/self-check';
import { ListSubmissionsQueryDto } from 'src/model/dtos/submission/listSubmissions.dto';
import {
  Assessment,
  AssessmentStatus,
} from 'src/model/schemas/assessment.schema';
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
  AiServiceUnavailableError,
} from '../ai/ai-client.service';
import {
  AssessmentJobView,
  AssessmentRequest,
  AssessmentResult,
  AssessmentSummary,
  JobError,
  OutcomeJobResult,
} from '../ai/ai-contract';
import { logAiError } from '../ai/log-ai-error';
import {
  OutcomeSummaryRow,
  toOutcomeSummary,
} from '../assessment/assessment-view';
import { AssessmentService } from '../assessment/assessment.service';
import { buildOutcomeRequest } from '../assessment/snapshot';
import { StudentReport, toStudentReport } from '../assessment/student-report';
import { AssignmentAccess, AuthUser } from '../assignment/assignment-access';
import { decodeFilename } from '../assignment/spec-version.service';
import { CheckConfigService } from '../check-config/check-config.service';
import { TestGroupService } from '../check-config/test-group.service';
import { AccountService } from '../me/account.service';
import { AiErasureService } from '../me/ai-erasure.service';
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
const MANAGER_LIST_LIMIT = 500;
// Bài chưa gửi được cần mỗi bài một lời gọi ai-api; một lớp có thể có hàng trăm bài như vậy.
// Giới hạn riêng cho bài chưa có job và bài đã có: bài đang chạy không được giữ chỗ của bài chưa gửi.
const LIST_SYNC_LIMIT = 50;
// Bài tự kiểm tra: mỗi lượt đọc danh sách chỉ gửi lại chừng này bài; bài còn lại chờ lượt đọc sau.
const MAX_RESENDS_PER_READ = 5;
// Danh sách chỉ cần `summary`; bài phải gửi lại được đọc lại đủ field trước khi `sync` dựng yêu cầu.
const LIST_FIELDS =
  '-checkResult.tests -checkResult.compile -checkResult.rules -snapshot -redactedLines';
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
  // Chỉ có ở bài đánh giá (D45).
  isLatest?: boolean;
  assessmentId?: string | null;
  assessmentStatus?: AssessmentStatus | 'pending' | null;
  report?: StudentReport | null; // khác null chỉ khi đang công bố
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
  // Chỉ có ở bài đánh giá (D45).
  studentLabel?: string | null;
  isLatest?: boolean;
  assessmentId?: string | null;
  assessmentStatus?: AssessmentStatus | 'pending' | null;
  outcomeSummary?: OutcomeSummaryRow[] | null;
}

// Bài đánh giá của chính người gọi, ở mọi bài tập lớn (H4).
export interface MyAssessmentItem extends SubmissionListItem {
  assignmentId: string;
  assignmentTitle: string;
}

interface UploadedSource {
  name: string;
  size: number;
  sha256: string;
  data: Buffer;
}

// Bài tải lên cho cả lớp không có người nộp: chỉ người đang quản lý bài đọc được (D53).
const isStudentOwner = (user: AuthUser, submission: Submission): boolean =>
  submission.source === 'student' &&
  String(submission.uploadedBy) === String(user.userId);

export function submitUploadLimits(
  config: Pick<SelfCheckConfig, 'submitFileMaxBytes'>,
) {
  return {
    fileSize: config.submitFileMaxBytes,
    files: MAX_SUBMISSION_FILES,
    fields: 1,
    fieldSize: 64,
    // Xem `zipUploadLimits`.
    fieldNestingDepth: 0,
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
    private readonly assessments: AssessmentService,
    private readonly accounts: AccountService,
    private readonly erasure: AiErasureService,
    @Inject(SELF_CHECK_CONFIG) private readonly config: SelfCheckConfig,
  ) {}

  async submitSelfCheck(
    user: AuthUser,
    assignmentId: string,
    mode: unknown,
    files: Express.Multer.File[],
    requestId: string,
  ): Promise<{ view: SubmissionView; reused: boolean }> {
    if (mode !== 'self_check') throw invalidMode();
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
    let doc: Submission;
    try {
      doc = await this.store(sources, {
        ...owner,
        source: 'student',
        studentRef: hmacRef(
          this.config.studentRefSecret,
          `${owner.assignmentId}:${owner.uploadedBy}`,
        ),
        snapshot,
        snapshotHash,
        contentKey,
        dedupeKey,
      });
    } catch (error) {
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

  // Lưu file rồi tạo bài ở `queued`, chưa gửi; lỗi ở giữa thì xoá các file đã lưu và ném tiếp.
  // Bài sinh viên tự nộp chỉ được giữ khi tài khoản còn (C8).
  async store(
    sources: UploadedSource[],
    fields: { assignmentId: string } & Partial<Submission>,
  ): Promise<Submission> {
    const stored: SubmissionFile[] = [];
    let doc: Submission;
    try {
      for (const { name, size, sha256, data } of sources) {
        const storageId = await this.storage.save(name, data, {
          assignmentId: fields.assignmentId,
          kind: 'submission',
        });
        stored.push({ name, size, sha256, storageId });
      }
      doc = await this.submissionModel.create({
        ...fields,
        files: stored,
        status: 'queued',
        stage: null,
        checkResult: null,
        error: null,
        jobId: null,
      });
    } catch (error) {
      await this.discardFiles(stored);
      throw error;
    }
    if (fields.source === 'student') {
      await this.accounts.confirmWrite(String(fields.uploadedBy), () =>
        this.discard(doc),
      );
    }
    return doc;
  }

  // Một lượt đọc danh sách xen vào có thể đã gửi bài hoặc ghi bản đánh giá, nên gỡ cả hai.
  private async discard(doc: Submission): Promise<void> {
    const id = String(doc._id);
    await this.submissionModel.deleteMany({ _id: id }).exec();
    await this.erasure.mark([id]);
    await this.assessments.deleteBySubmission(id);
    await this.discardFiles(doc.files);
  }

  // Người nộp đọc được cả khi bài tập lớn đã đóng; người khác phải quản lý bài, không thì 404.
  async findReadable(
    user: AuthUser,
    submissionId: string,
  ): Promise<{ doc: Submission; manages: boolean }> {
    const doc = isObjectIdOrHexString(submissionId)
      ? await this.submissionModel.findById(submissionId).exec()
      : null;
    const assignment =
      doc && (await this.assignmentModel.findById(doc.assignmentId).exec());
    const manages = !!assignment && this.access.canManage(user, assignment);
    if (!doc || !(manages || isStudentOwner(user, doc))) {
      throw new NotFoundException('Submission not found');
    }
    return { doc, manages };
  }

  async get(
    user: AuthUser,
    submissionId: string,
    requestId: string,
  ): Promise<SubmissionView> {
    const { doc, manages } = await this.findReadable(user, submissionId);
    if (!(await this.sync([doc], requestId))) return this.viewFor(doc, manages);
    const fresh = await this.submissionModel.findById(doc._id).exec();
    return this.viewFor(fresh ?? doc, manages);
  }

  // Bài đánh giá có thêm các khoá M5, tuỳ người đọc có quản lý bài hay không.
  async viewFor(
    doc: Submission,
    manages: boolean,
    reused = false,
  ): Promise<SubmissionView> {
    const view = toView(doc, reused);
    if (doc.mode === 'self_check') return view;
    const [latest, assessment] = await Promise.all([
      this.findLatest(doc),
      this.assessments.findBySubmission(String(doc._id)),
    ]);
    return {
      ...view,
      ...progressFor(doc, assessment, manages),
      checkResult: null,
      updatedAt: manages ? view.updatedAt : view.createdAt,
      isLatest: String(latest?._id) === String(doc._id),
      report:
        assessment?.status === 'released' ? toStudentReport(assessment) : null,
    };
  }

  // Bài mới nhất của cùng sinh viên. Bài hỏng cũng tính: bỏ qua nó thì `isLatest` làm lộ bài đã hỏng (D54).
  async findLatest(
    owner: Pick<Submission, 'assignmentId' | 'mode' | 'source' | 'studentRef'>,
  ): Promise<Submission | undefined> {
    const { assignmentId, mode, source, studentRef } = owner;
    const [latest] = await this.submissionModel
      .find({ assignmentId, mode, source, studentRef })
      .sort({ createdAt: -1, _id: -1 })
      .limit(1)
      .exec();
    return latest;
  }

  // Người quản lý bài thấy mọi bài nộp, trừ khi `mine`; người khác chỉ thấy bài của mình.
  async list(
    user: AuthUser,
    assignmentId: string,
    query: ListSubmissionsQueryDto,
    requestId: string,
  ): Promise<SubmissionListItem[]> {
    const { mode } = query;
    if (mode !== 'self_check' && mode !== 'assessment') throw invalidMode();
    const assignment = await this.access.findVisible(user, assignmentId);
    const manages = this.access.canManage(user, assignment);
    const own = query.mine === 'true' || !manages;
    const filter = {
      assignmentId: String(assignment._id),
      mode,
      ...(own ? { uploadedBy: user.userId, source: 'student' } : {}),
    };
    if (mode === 'self_check') {
      const docs = await this.findSynced(filter, LIST_LIMIT, requestId);
      return docs.map(toListItem);
    }

    if (own && query.source === 'bulk') return [];
    const scope = {
      ...filter,
      ...(query.source ? { source: query.source } : {}),
    };
    const limit = Math.min(
      query.limit ?? LIST_LIMIT,
      manages ? MANAGER_LIST_LIMIT : LIST_LIMIT,
    );
    const docs = await this.findSynced(
      query.latestOnly
        ? { _id: { $in: await this.latestIds(scope, limit) } }
        : scope,
      limit,
      requestId,
    );
    return this.toAssessmentItems(docs, manages);
  }

  // Kể cả bài tập lớn đã đóng: báo cáo có thể được công bố sau khi lưu trữ. Luôn che như với người
  // nộp (D54), dù giờ người gọi quản lý bài tập lớn đó.
  async listOwnAssessments(
    user: AuthUser,
    requestId: string,
  ): Promise<MyAssessmentItem[]> {
    const docs = await this.findSynced(
      { uploadedBy: user.userId, mode: 'assessment', source: 'student' },
      LIST_LIMIT,
      requestId,
    );
    const [items, assignments] = await Promise.all([
      this.toAssessmentItems(docs, false),
      this.assignmentModel
        .find({ _id: { $in: docs.map((doc) => String(doc.assignmentId)) } })
        .select('title')
        .exec(),
    ]);
    const titles = new Map(
      assignments.map(({ _id, title }) => [String(_id), title]),
    );
    return items.map((item, i) => {
      const assignmentId = String(docs[i].assignmentId);
      return {
        ...item,
        assignmentId,
        assignmentTitle: titles.get(assignmentId) ?? '',
      };
    });
  }

  // `docs` xếp mới trước và không lọc theo trạng thái, nên bài đầu tiên của mỗi sinh viên là bài mới nhất.
  private async toAssessmentItems(
    docs: Submission[],
    manages: boolean,
  ): Promise<SubmissionListItem[]> {
    const assessments = await this.assessments.mapForList(
      docs.map((doc) => String(doc._id)),
    );
    const seen = new Set<string>();
    return docs.map((doc) => {
      const student = studentKey(doc);
      const isLatest = !seen.has(student);
      seen.add(student);
      return toAssessmentListItem(
        doc,
        assessments.get(String(doc._id)) ?? null,
        manages,
        isLatest,
      );
    });
  }

  private async findSynced(
    filter: object,
    limit: number,
    requestId: string,
  ): Promise<Submission[]> {
    const find = () =>
      this.submissionModel
        .find(filter)
        .select(LIST_FIELDS)
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit)
        .exec();
    const docs = await find();
    const oldest = docs.filter(isPending).reverse();
    // Bài gửi hỏng xếp cuối, không thì hai bài hỏng mãi sẽ chặn cả lớp.
    const failedAt = (doc: Submission) => doc.sendFailedAt?.getTime() ?? 0;
    const unsent = oldest
      .filter((doc) => !doc.jobId)
      .sort((a, b) => failedAt(a) - failedAt(b))
      .slice(0, LIST_SYNC_LIMIT);
    const batch = [
      ...oldest.filter((doc) => doc.jobId).slice(0, LIST_SYNC_LIMIT),
      ...(await this.loadToSend(unsent)),
    ];
    return (await this.sync(batch, requestId)) ? find() : docs;
  }

  // Đủ field để dựng yêu cầu gửi; cùng thứ tự với `findSynced` (Mongo xếp field thiếu lên đầu).
  private async loadToSend(docs: Submission[]): Promise<Submission[]> {
    if (docs.length === 0) return [];
    return this.submissionModel
      .find({ _id: { $in: docs.map((doc) => doc._id) } })
      .sort({ sendFailedAt: 1, createdAt: 1, _id: 1 })
      .exec();
  }

  // Bài mới nhất của mỗi sinh viên, mới trước. Xếp ở đây vì `$sort` không limit phải giữ cả bản chụp trong bộ nhớ của Mongo.
  private async latestIds(filter: object, limit: number): Promise<string[]> {
    const docs = await this.submissionModel
      .find(filter)
      .select('source studentRef createdAt')
      .exec();
    const newest = new Map<string, Submission>();
    for (const doc of docs.sort(newestFirst)) {
      const student = studentKey(doc);
      if (!newest.has(student)) newest.set(student, doc);
    }
    return [...newest.values()].slice(0, limit).map((doc) => String(doc._id));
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
  async sync(docs: Submission[], requestId: string): Promise<boolean> {
    const pending = docs.filter(isPending);
    if (pending.length === 0) return false;

    // Kéo kết quả trước: một bài không gửi được không được che kết quả đã có của bài khác.
    // ai-api đang không dùng được thì dừng: gọi tiếp chỉ bắt người đọc chờ thêm.
    const withJob = pending.filter((doc) => doc.jobId);
    if (withJob.length > 0 && !(await this.pullJobs(withJob, requestId))) {
      return true;
    }
    const unsent = pending
      .filter((doc) => !doc.jobId)
      .filter(
        (doc, i) => doc.mode === 'assessment' || i < MAX_RESENDS_PER_READ,
      );
    // 5xx có thể do riêng một bài nên thử bài kế; hai bài liên tiếp thì coi như ai-api hỏng.
    let failedBefore = false;
    for (const doc of unsent) {
      const failure = await this.trySend(doc, ticketOf(doc), requestId);
      if (failure && (failedBefore || !isServerError(failure))) return true;
      failedBefore = !!failure;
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
    const byId = new Map(jobs.filter(Boolean).map((job) => [job.jobId, job]));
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
    // Kết quả đã được ghi thành bản đánh giá trước khi mất job: chỉ còn thiếu bước đánh dấu xong.
    if (
      doc.mode === 'assessment' &&
      (await this.assessments.findBySubmission(String(doc._id)))
    ) {
      await this.submissionModel
        .updateOne(
          { _id: doc._id, status: doc.status },
          { $set: { status: 'done', stage: 'done' } },
        )
        .exec();
      return;
    }
    const failed = await this.failAndRefund(
      { _id: doc._id, status: doc.status },
      'Kết quả của lượt kiểm tra này đã bị mất, hãy nộp lại bài',
      ticketOf(doc),
    );
    if (failed) {
      this.logger.warn(
        `${doc.mode}_lost reason=${reason} requestId=${requestId} submissionId=${doc._id} jobId=${doc.jobId}`,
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
      if (doc.mode === 'assessment') {
        if (!isOutcomeResult(job.result)) {
          await this.failLost(doc, 'result_invalid', requestId);
          return;
        }
        // Kết quả có tên case của nhóm ẩn nên không chép vào bài nộp. Bản đánh giá ghi trước: hỏng
        // giữa hai lần ghi thì lần đọc sau thấy bài chưa `done` và làm nốt.
        await this.assessments.ensureFromJob(doc, job.result);
        set = { status: 'done', stage: 'done' };
      } else {
        set = { status: 'done', stage: 'done', checkResult: job.result };
      }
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
        `${doc.mode}_unknown_job_status status=${JSON.stringify(job.status)} requestId=${requestId} submissionId=${doc._id} jobId=${doc.jobId}`,
      );
      return;
    }
    await this.submissionModel
      .updateOne({ _id: doc._id, status: doc.status }, { $set: set })
      .exec();
  }

  // Gửi bài chưa có job; trả false khi ai-api không dùng được (bài giữ `queued`). Bị từ chối thì
  // bài hỏng và lượt (nếu có) được hoàn, đúng một lần dù nhiều request cùng gửi.
  async send(
    doc: Submission,
    ticket: SelfCheckTicket | null,
    requestId: string,
  ): Promise<boolean> {
    return !(await this.trySend(doc, ticket, requestId));
  }

  // Như `send`, nhưng trả lỗi "không dùng được" để nơi gọi phân biệt được loại lỗi.
  private async trySend(
    doc: Submission,
    ticket: SelfCheckTicket | null,
    requestId: string,
  ): Promise<AiServiceUnavailableError | null> {
    const unsent = { _id: doc._id, status: 'queued' as const, jobId: null };
    try {
      const { jobId } = await this.ai.createAssessment(
        requestOf(doc),
        requestId,
      );
      const { matchedCount } = await this.submissionModel
        .updateOne(unsent, { $set: { jobId } })
        .exec();
      if (matchedCount === 0) await this.markJobOfErased(doc);
      return null;
    } catch (error) {
      logAiError(
        this.logger,
        error,
        `requestId=${requestId} submissionId=${doc._id}`,
      );
      if (!(error instanceof AiServiceRejectedError)) {
        // Hết hạn chờ không có nghĩa là ai-api chưa nhận bài.
        await this.markJobOfErased(doc);
        await this.submissionModel
          .updateOne(unsent, { $set: { sendFailedAt: new Date() } })
          .exec();
        return error;
      }
      await this.failAndRefund(
        unsent,
        `ai-api từ chối yêu cầu kiểm tra (${error.status} ${error.code})`,
        ticket,
      );
      return null;
    }
  }

  // Bài bị xoá trong lúc gửi: job vừa tạo ở ai-api phải có dấu để được xoá theo (C8).
  private async markJobOfErased({ _id }: Submission): Promise<void> {
    if (await this.submissionModel.exists({ _id }).exec()) return;
    await this.erasure.mark([String(_id)]);
  }
}

const invalidMode = () =>
  apiError('invalid_mode', 'mode phải là self_check hoặc assessment');

// Đủ những gì `ensureFromJob` đọc, để một kết quả hỏng không ném lỗi giữa chừng.
const isOutcomeResult = (
  result: AssessmentJobView['result'],
): result is OutcomeJobResult => {
  const { criteria, outcomes, outcomeDefs, outcomeThreshold, suggestions } =
    result as OutcomeJobResult;
  return (
    [criteria, outcomes, outcomeDefs].every(
      (items) =>
        Array.isArray(items) &&
        items.every((item) => typeof item?.code === 'string'),
    ) &&
    outcomes.every(({ level }) => ['assignment', 'course'].includes(level)) &&
    Number.isFinite(outcomeThreshold) &&
    Array.isArray(suggestions)
  );
};

// ai-api có trả lời, không phải sai token hay URL: lỗi có thể chỉ của một bài.
const isServerError = ({ status, reason }: AiServiceUnavailableError) =>
  status !== undefined && reason === 'unavailable';

const isPending = (doc: Submission) =>
  doc.status === 'queued' || doc.status === 'running';

// Mã sinh viên của bài tự nộp và của bài tải cả lớp là hai tập riêng (D24).
const studentKey = (doc: Submission) => `${doc.source}:${doc.studentRef}`;

const createdAtOf = (doc: Submission) =>
  (doc as Submission & { createdAt: Date }).createdAt;

const newestFirst = (a: Submission, b: Submission) =>
  createdAtOf(b).getTime() - createdAtOf(a).getTime() ||
  (String(a._id) < String(b._id) ? 1 : -1);

// Người không quản lý bài chỉ thấy "đã nhận" hoặc "đã công bố": bước chạy, thời điểm và loại lỗi phụ
// thuộc test ẩn (D54). Vì vậy tính từ bản đánh giá, không từ `Submission.status`.
function progressFor(
  doc: Submission,
  assessment: Assessment | null,
  manages: boolean,
) {
  if (manages) {
    return {
      status: doc.status,
      stage: doc.stage,
      error: toError(doc),
      assessmentId: assessment ? String(assessment._id) : null,
      assessmentStatus: assessment?.status ?? null,
    };
  }
  const released = assessment?.status === 'released';
  return {
    status: released ? ('done' as const) : ('queued' as const),
    stage: null,
    error: null,
    assessmentId: null,
    assessmentStatus: released ? ('released' as const) : ('pending' as const),
  };
}

// Dựng chỉ từ bài đã lưu, để gửi lại lúc nào cũng ra đúng nội dung cũ.
function requestOf(doc: Submission): AssessmentRequest {
  if (doc.snapshot.mode === 'self_check') return buildAssessmentRequest(doc);
  return buildOutcomeRequest(doc.snapshot, {
    submissionId: String(doc._id),
    assignmentId: String(doc.assignmentId),
    studentRef: doc.studentRef,
    files: doc.files,
    redactedLines: doc.redactedLines,
  });
}

// Lượt phải hoàn khi bài bị từ chối; bài đánh giá không dùng lượt nào (D22).
function ticketOf(doc: Submission): SelfCheckTicket | null {
  if (doc.mode === 'assessment') return null;
  const { createdAt } = doc as Submission & { createdAt: Date };
  return {
    userId: String(doc.uploadedBy),
    day: quotaDay(createdAt).day, // ngày nộp, không phải ngày đọc
  };
}

export const isDedupeConflict = (error: {
  code?: number;
  keyPattern?: Record<string, unknown>;
}) => error.code === MONGO_DUPLICATE_KEY && !!error.keyPattern?.dedupeKey;

// Đúng các file phải nộp, mỗi file một lần, không file rỗng.
export function requireSubmitFiles(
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

function toError(doc: Submission): JobError | null {
  return doc.error
    ? { code: doc.error.code, message: doc.error.message }
    : null;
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
    createdAt: createdAtOf(doc),
  };
}

function toAssessmentListItem(
  doc: Submission,
  assessment: Assessment | null,
  manages: boolean,
  isLatest: boolean,
): SubmissionListItem {
  const { error, ...progress } = progressFor(doc, assessment, manages);
  const visible = manages ? assessment : null;
  return {
    ...toListItem(doc),
    ...progress,
    errorCode: error?.code ?? null,
    summary: visible?.evidence.summary ?? null,
    studentLabel: manages ? doc.studentLabel : null,
    isLatest,
    outcomeSummary: visible && toOutcomeSummary(visible),
  };
}

function toView(doc: Submission, reused = false): SubmissionView {
  return {
    id: String(doc._id),
    assignmentId: String(doc.assignmentId),
    mode: doc.mode,
    source: doc.source,
    status: doc.status,
    stage: doc.stage,
    files: doc.files.map(({ name, size, sha256 }) => ({ name, size, sha256 })),
    checkResult: doc.checkResult,
    error: toError(doc),
    reused,
    createdAt: createdAtOf(doc),
    updatedAt: (doc as Submission & { updatedAt: Date }).updatedAt,
  };
}
