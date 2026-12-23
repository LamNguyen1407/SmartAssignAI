import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { apiError } from 'src/common/api-error';
import { hmacRef } from 'src/common/hmac-ref';
import { SELF_CHECK_CONFIG, SelfCheckConfig } from 'src/config/self-check';
import { Assignment } from 'src/model/schemas/assignment.schema';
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
import { AssessmentResult, JobError } from '../ai/ai-contract';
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

  // Gửi bài chưa có job. Không dùng được ai-api thì bài giữ `queued`; bị từ chối thì bài hỏng và
  // lượt được hoàn, đúng một lần dù nhiều request cùng gửi.
  private async send(
    doc: Submission,
    ticket: SelfCheckTicket | null,
    requestId: string,
  ): Promise<void> {
    const unsent = { _id: doc._id, status: 'queued', jobId: null };
    try {
      const { jobId } = await this.ai.createAssessment(
        buildAssessmentRequest(doc),
        requestId,
      );
      await this.submissionModel.updateOne(unsent, { $set: { jobId } }).exec();
    } catch (error) {
      logAiError(
        this.logger,
        error,
        `requestId=${requestId} submissionId=${doc._id}`,
      );
      if (!(error instanceof AiServiceRejectedError)) return;
      const failed = await this.submissionModel
        .updateOne(unsent, {
          $set: {
            status: 'failed',
            error: {
              code: 'internal_error',
              message: `ai-api từ chối yêu cầu kiểm tra (${error.status} ${error.code})`,
            },
            dedupeKey: null,
          },
        })
        .exec();
      if (failed.modifiedCount === 1) await this.quota.refund(ticket);
    }
  }
}

function requireSelfCheckMode(mode: unknown): void {
  if (mode !== 'self_check') {
    throw apiError('invalid_mode', 'Chỉ hỗ trợ mode=self_check');
  }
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
