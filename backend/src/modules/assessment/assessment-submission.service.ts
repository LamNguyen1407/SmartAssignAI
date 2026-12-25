import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { apiError } from 'src/common/api-error';
import { hmacRef } from 'src/common/hmac-ref';
import { ASSESSMENT_CONFIG, AssessmentConfig } from 'src/config/assessment';
import { SELF_CHECK_CONFIG, SelfCheckConfig } from 'src/config/self-check';
import { Submission } from 'src/model/schemas/submission.schema';
import { Role, User } from 'src/model/schemas/user.schema';
import { AssignmentAccess, AuthUser } from '../assignment/assignment-access';
import { accountGone } from '../me/account.service';
import { ConsentService } from '../me/consent.service';
import { contentKeyOf } from '../submission/self-check-snapshot';
import { FileStorage } from '../storage/file-storage';
import { canonicalJson, sha256Hex } from '../submission/snapshot-hash';
import {
  isDedupeConflict,
  requireSubmitFiles,
  SubmissionService,
  SubmissionView,
} from '../submission/submission.service';
import { AssessmentSnapshotService } from './assessment-snapshot.service';
import { findPiiLines, piiTermsFromUser } from './pii-lines';

@Injectable()
export class AssessmentSubmissionService {
  constructor(
    @InjectModel(Submission.name)
    private readonly submissionModel: Model<Submission>,
    @InjectModel(User.name) private readonly userModel: Model<User>,
    private readonly access: AssignmentAccess,
    private readonly consent: ConsentService,
    private readonly snapshots: AssessmentSnapshotService,
    private readonly submissions: SubmissionService,
    private readonly storage: FileStorage,
    @Inject(SELF_CHECK_CONFIG) private readonly selfCheck: SelfCheckConfig,
    @Inject(ASSESSMENT_CONFIG) private readonly config: AssessmentConfig,
  ) {}

  async submit(
    user: AuthUser,
    assignmentId: string,
    files: Express.Multer.File[],
    requestId: string,
  ): Promise<{ view: SubmissionView; reused: boolean }> {
    if (user.role !== Role.USER) throw new ForbiddenException();
    const assignment = await this.access.findVisible(user, assignmentId);
    // Không dùng LlmConsentGuard: `mode` nằm trong multipart, guard chạy trước khi đọc được nó.
    if (!(await this.consent.hasConsented(user.userId))) {
      throw apiError(
        'llm_consent_required',
        'Cần đồng ý gửi dữ liệu cho nhà cung cấp LLM trước',
      );
    }
    const snapshot = await this.snapshots.take(assignment, true);
    const sources = requireSubmitFiles(files, snapshot.submitFiles);
    const snapshotHash = sha256Hex(canonicalJson(snapshot));
    const contentKey = contentKeyOf(sources, snapshotHash);

    // Id lấy từ bản ghi, không từ URL: id viết hoa phải ra cùng khoá.
    const id = String(assignment._id);
    const owner = {
      assignmentId: id,
      mode: 'assessment' as const,
      source: 'student' as const,
      studentRef: hmacRef(
        this.selfCheck.studentRefSecret,
        `${id}:${user.userId}`,
      ),
    };
    const latest = await this.submissions.findLatest(owner);
    if (latest?.contentKey === contentKey && latest.status !== 'failed') {
      return this.reuse(latest);
    }
    // Xét số lần nộp trước: đã hết lượt thì câu trả lời không được đổi theo tiến độ của bài cuối (D54).
    const finished = !latest || (await this.isFinished(latest, requestId));
    await this.requireBelowLimit(owner);
    if (!finished) throw inProgress();

    // Khoá của "bài kế tiếp sau bài mới nhất": hai lần nộp song song tranh cùng một khoá, kể cả
    // khi khác nội dung, nên không vượt được hai luật ở trên.
    const dedupeKey = sha256Hex(
      [owner.studentRef, id, owner.mode, latest ? String(latest._id) : ''].join(
        ':',
      ),
    );
    const person = await this.userModel.findById(user.userId).exec();
    if (!person) throw accountGone();
    let doc: Submission;
    try {
      doc = await this.submissions.store(sources, {
        ...owner,
        uploadedBy: user.userId,
        studentLabel: person.name,
        llmReviewAllowed: snapshot.llmReviewAllowed,
        redactedLines: findPiiLines(
          sources.map(({ name, data }) => ({
            name,
            content: data.toString('utf8'),
          })),
          piiTermsFromUser(person),
        ),
        snapshot,
        snapshotHash,
        contentKey,
        dedupeKey,
      });
    } catch (error) {
      if (!isDedupeConflict(error)) throw error;
      const winner = await this.submissionModel
        .findOne({ ...owner, dedupeKey })
        .exec();
      // Bài thắng đã hỏng và nhả khoá trong lúc đó: xét lại từ đầu.
      if (!winner) return this.submit(user, assignmentId, files, requestId);
      if (winner.contentKey !== contentKey) throw inProgress();
      return this.reuse(winner);
    }
    await this.submissions.send(doc, null, requestId);
    return { view: await this.submissions.viewFor(doc, false), reused: false };
  }

  // 413 theo kích thước đã lưu, trước khi đọc file vào bộ nhớ.
  async readFile(
    user: AuthUser,
    submissionId: string,
    index: string,
  ): Promise<{ name: string; content: string }> {
    const { doc } = await this.submissions.findReadable(user, submissionId);
    const file = /^\d+$/.test(index) ? doc.files[Number(index)] : undefined;
    if (!file) throw new NotFoundException('File not found');
    const limit = this.config.submissionViewMaxBytes;
    if (file.size > limit) {
      throw apiError(
        'file_too_large',
        `File "${file.name}" lớn hơn ${limit} byte nên không xem được ở đây`,
      );
    }
    const data = await this.storage.read(file.storageId);
    if (!data) throw new NotFoundException('File not found');
    return { name: file.name, content: data.toString('utf8') };
  }

  private async reuse(
    doc: Submission,
  ): Promise<{ view: SubmissionView; reused: boolean }> {
    return {
      view: await this.submissions.viewFor(doc, false, true),
      reused: true,
    };
  }

  // Trạng thái chỉ đổi khi có người đọc, nên hỏi ai-api trước khi kết luận bài cũ chưa xong.
  private async isFinished(
    latest: Submission,
    requestId: string,
  ): Promise<boolean> {
    if (!(await this.submissions.sync([latest], requestId))) return true;
    const fresh = await this.submissionModel.findById(latest._id).exec();
    return !fresh || fresh.status === 'done' || fresh.status === 'failed';
  }

  // Bài hỏng không tính: lỗi là của hệ thống.
  private async requireBelowLimit(
    owner: Pick<Submission, 'assignmentId' | 'mode' | 'source' | 'studentRef'>,
  ): Promise<void> {
    const limit = this.config.maxSubmissions;
    const used = await this.submissionModel
      .countDocuments({ ...owner, status: { $ne: 'failed' } })
      .exec();
    if (used >= limit) {
      throw apiError(
        'assessment_limit_reached',
        `Mỗi bài tập lớn chỉ được nộp để đánh giá tối đa ${limit} lần`,
        { limit },
      );
    }
  }
}

const inProgress = () =>
  apiError(
    'assessment_in_progress',
    'Bài nộp trước đang được xử lý, hãy đợi xong rồi nộp lại',
  );
