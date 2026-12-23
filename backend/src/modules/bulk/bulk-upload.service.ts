import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { hmacRef } from 'src/common/hmac-ref';
import { ASSESSMENT_CONFIG, AssessmentConfig } from 'src/config/assessment';
import { SELF_CHECK_CONFIG, SelfCheckConfig } from 'src/config/self-check';
import { AssignmentDocument } from 'src/model/schemas/assignment.schema';
import { Submission } from 'src/model/schemas/submission.schema';
import { AssessmentSnapshotService } from '../assessment/assessment-snapshot.service';
import { findPiiLines, piiTermsFromLabel } from '../assessment/pii-lines';
import { AssessmentSnapshot } from '../assessment/snapshot';
import { AuthUser } from '../assignment/assignment-access';
import { contentKeyOf } from '../submission/self-check-snapshot';
import { canonicalJson, sha256Hex } from '../submission/snapshot-hash';
import {
  isDedupeConflict,
  SubmissionService,
} from '../submission/submission.service';
import { readClassZip, SkipReason, StudentFolder } from './bulk-zip';

export interface BulkUploadResult {
  created: number;
  reused: number;
  skipped: { label: string; reason: SkipReason }[];
  // Mỗi thư mục được nhận một id, kể cả bài dùng lại.
  submissionIds: string[];
}

// Phần giống nhau của mọi bài trong một lần tải.
interface Batch {
  assignmentId: string;
  uploadedBy: string;
  snapshot: AssessmentSnapshot;
  snapshotHash: string;
}

// Cùng một tên thư mục luôn ra cùng mã, nên tải lại không thành sinh viên mới. `label` đã ở dạng NFC.
export const bulkStudentRef = (
  assignmentId: string,
  label: string,
  secret: string,
): string => hmacRef(secret, `${assignmentId}:bulk:${label}`);

@Injectable()
export class BulkUploadService {
  private readonly logger = new Logger(BulkUploadService.name);

  constructor(
    @InjectModel(Submission.name)
    private readonly submissionModel: Model<Submission>,
    private readonly snapshots: AssessmentSnapshotService,
    private readonly submissions: SubmissionService,
    @Inject(SELF_CHECK_CONFIG) private readonly selfCheck: SelfCheckConfig,
    @Inject(ASSESSMENT_CONFIG) private readonly config: AssessmentConfig,
  ) {}

  // Không kiểm quyền: AssignmentManageGuard đã kiểm. Hỏng giữa chừng thì các bài trước giữ nguyên;
  // tải lại cùng zip sẽ dùng lại chúng.
  async upload(
    user: AuthUser,
    assignment: AssignmentDocument,
    zip: Buffer,
    llmReviewAllowed: boolean,
    requestId: string,
  ): Promise<BulkUploadResult> {
    const snapshot = await this.snapshots.take(assignment, llmReviewAllowed);
    const folders = readClassZip(zip, snapshot.submitFiles, {
      maxEntries: this.config.bulkMaxEntries,
      maxUncompressedBytes: this.config.bulkMaxUncompressedBytes,
      maxFileBytes: this.config.bulkMaxFileBytes,
      maxStudents: this.config.bulkMaxStudents,
    });
    const batch: Batch = {
      assignmentId: String(assignment._id),
      uploadedBy: user.userId,
      snapshot,
      snapshotHash: sha256Hex(canonicalJson(snapshot)),
    };

    const result: BulkUploadResult = {
      created: 0,
      reused: 0,
      skipped: [],
      submissionIds: [],
    };
    // ai-api không dùng được thì thôi gọi: bài còn lại chờ ở `queued`, lần đọc danh sách sau gửi lại.
    let aiAvailable = true;
    for (const folder of folders) {
      if (folder.skipReason) {
        result.skipped.push({ label: folder.label, reason: folder.skipReason });
        continue;
      }
      const { doc, reused } = await this.storeFolder(folder, batch);
      result.submissionIds.push(String(doc._id));
      if (reused) {
        result.reused += 1;
        continue;
      }
      result.created += 1;
      if (aiAvailable) {
        aiAvailable = await this.submissions.send(doc, null, requestId);
      }
    }
    this.logger.log(
      `Tải bài cả lớp requestId=${requestId} assignmentId=${batch.assignmentId} created=${result.created} reused=${result.reused} skipped=${result.skipped.length}`,
    );
    return result;
  }

  private async storeFolder(
    { label, files }: StudentFolder,
    batch: Batch,
  ): Promise<{ doc: Submission; reused: boolean }> {
    const { assignmentId, snapshot, snapshotHash } = batch;
    const sources = files.map(({ name, content }) => ({
      name,
      size: content.length,
      sha256: sha256Hex(content),
      data: content,
    }));
    const contentKey = contentKeyOf(sources, snapshotHash);
    const owner = {
      assignmentId,
      mode: 'assessment' as const,
      source: 'bulk' as const,
      studentRef: bulkStudentRef(
        assignmentId,
        label,
        this.selfCheck.studentRefSecret,
      ),
    };
    const latest = await this.submissions.findLatest(owner);
    if (latest?.contentKey === contentKey && latest.status !== 'failed') {
      return { doc: latest, reused: true };
    }

    const dedupeKey = sha256Hex(
      [
        owner.studentRef,
        assignmentId,
        owner.source,
        contentKey,
        latest ? String(latest._id) : '',
      ].join(':'),
    );
    try {
      const doc = await this.submissions.store(sources, {
        ...owner,
        uploadedBy: batch.uploadedBy,
        studentLabel: label,
        llmReviewAllowed: snapshot.llmReviewAllowed,
        redactedLines: findPiiLines(
          files.map(({ name, content }) => ({
            name,
            content: content.toString('utf8'),
          })),
          piiTermsFromLabel(label),
        ),
        snapshot,
        snapshotHash,
        contentKey,
        dedupeKey,
      });
      return { doc, reused: false };
    } catch (error) {
      if (!isDedupeConflict(error)) throw error;
      // Cùng zip đang được tải song song.
      const winner = await this.submissionModel
        .findOne({ ...owner, dedupeKey })
        .exec();
      if (winner) return { doc: winner, reused: true };
      // Bài thắng đã hỏng và nhả khoá trong lúc đó: xét lại từ đầu.
      return this.storeFolder({ label, files, skipReason: null }, batch);
    }
  }
}
