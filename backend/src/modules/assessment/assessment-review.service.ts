import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { apiError } from 'src/common/api-error';
import {
  PatchAssessmentDto,
  PatchCriterionDto,
  PatchSuggestionDto,
} from 'src/model/dtos/assessment/patchAssessment.dto';
import {
  Assessment,
  AssessmentCriterion,
  AssessmentRelease,
  AssessmentStatus,
  AssessmentSuggestion,
} from 'src/model/schemas/assessment.schema';
import { AuthUser } from '../assignment/assignment-access';
import {
  aggregateOutcomes,
  effectiveScore,
  levelToScore,
  OutcomeRow,
} from './aggregation';
import { AssessmentView } from './assessment-view';
import { AssessmentService } from './assessment.service';

// Vòng đời draft → reviewed → released, rút lại thì về reviewed (H4). Mọi thao tác ghi kèm điều kiện `revision` và `status`,
// nên bản được duyệt, được công bố đúng là bản người gọi đang thấy.
@Injectable()
export class AssessmentReviewService {
  constructor(
    @InjectModel(Assessment.name)
    private readonly assessmentModel: Model<Assessment>,
    private readonly assessments: AssessmentService,
  ) {}

  // Sửa bản đã duyệt đưa nó về `draft`: chỉ bản đã duyệt mới được công bố. Không đổi gì thì không ghi.
  async patch(
    user: AuthUser,
    id: string,
    dto: PatchAssessmentDto,
  ): Promise<AssessmentView> {
    const doc = await this.assessments.findForManager(user, id);
    if (doc.status === 'released') throw released();
    if (doc.revision !== dto.revision) throw conflict();
    const criteria = editCriteria(doc.criteria, dto.criteria ?? []);
    const suggestions = editSuggestions(doc.suggestions, dto.suggestions ?? []);
    if (
      JSON.stringify([criteria, suggestions]) ===
      JSON.stringify([doc.criteria, doc.suggestions])
    ) {
      return this.assessments.view(doc);
    }
    const updated = await this.assessmentModel
      .findOneAndUpdate(
        {
          _id: doc._id,
          revision: dto.revision,
          status: { $ne: 'released' },
        },
        {
          $set: {
            criteria,
            suggestions,
            outcomes: recompute(doc, criteria),
            status: 'draft',
            lastEditedBy: user.userId,
            lastEditedAt: new Date(),
            reviewedBy: null,
            reviewedAt: null,
          },
          $inc: { revision: 1 },
        },
        { new: true },
      )
      .exec();
    if (updated) return this.assessments.view(updated);
    const fresh = await this.assessmentModel.findById(doc._id).exec();
    throw fresh?.status === 'released' ? released() : conflict();
  }

  async review(
    user: AuthUser,
    id: string,
    revision: number,
  ): Promise<AssessmentView> {
    const doc = await this.assessments.findForManager(user, id);
    if (doc.status === 'released') throw released();
    if (doc.status === 'reviewed') {
      return this.assessments.view(requireNext(doc, revision));
    }
    const updated = await this.assessmentModel
      .findOneAndUpdate(
        { _id: doc._id, status: 'draft', revision },
        {
          $set: {
            status: 'reviewed',
            reviewedBy: user.userId,
            reviewedAt: new Date(),
          },
          $inc: { revision: 1 },
        },
        { new: true },
      )
      .exec();
    return this.assessments.view(
      updated ?? (await this.movedOn(doc, 'reviewed', revision)),
    );
  }

  // Mỗi lần công bố giữ một bản chụp nội dung. Điều kiện `revision` bảo đảm bản chụp (lấy từ bản vừa
  // đọc) đúng là bản được công bố, và không có hai mục cùng `number`.
  async release(
    user: AuthUser,
    id: string,
    revision: number,
  ): Promise<AssessmentView> {
    const doc = await this.assessments.findForManager(user, id);
    if (doc.source === 'bulk') {
      throw apiError(
        'bulk_not_releasable',
        'Bài tải lên cho cả lớp không công bố được',
      );
    }
    if (doc.status === 'released') {
      return this.assessments.view(requireNext(doc, revision));
    }
    if (doc.status === 'draft') {
      throw apiError(
        'assessment_not_reviewed',
        'Cần duyệt bản đánh giá trước khi công bố',
      );
    }
    const releasedAt = new Date();
    const release: AssessmentRelease = {
      number: doc.releases.length + 1,
      revision,
      releasedAt,
      releasedBy: user.userId,
      reviewedBy: doc.reviewedBy,
      withdrawnAt: null,
      withdrawnBy: null,
      criteria: doc.criteria,
      outcomes: doc.outcomes,
      suggestions: doc.suggestions,
    };
    const updated = await this.assessmentModel
      .findOneAndUpdate(
        { _id: doc._id, status: 'reviewed', revision },
        {
          $set: { status: 'released', releasedBy: user.userId, releasedAt },
          $push: { releases: release },
          $inc: { revision: 1 },
        },
        { new: true },
      )
      .exec();
    return this.assessments.view(
      updated ?? (await this.movedOn(doc, 'released', revision)),
    );
  }

  // Thua một lệnh giống hệt chạy song song (bấm hai lần) thì trả bản ghi như khi gọi lặp (H4).
  private async movedOn(
    { _id }: Assessment,
    status: AssessmentStatus,
    revision: number,
  ): Promise<Assessment> {
    const fresh = await this.assessmentModel.findById(_id).exec();
    if (fresh?.status !== status) throw conflict();
    return requireNext(fresh, revision);
  }

  // Báo cáo ẩn khỏi sinh viên ngay; muốn sửa thì sửa, duyệt và công bố lại như thường (D11).
  async withdraw(
    user: AuthUser,
    id: string,
    revision: number,
  ): Promise<AssessmentView> {
    const doc = await this.assessments.findForManager(user, id);
    if (isWithdrawnFrom(doc, revision)) return this.assessments.view(doc);
    if (doc.status !== 'released') {
      throw apiError(
        'assessment_not_released',
        'Bản đánh giá chưa công bố nên không có gì để rút lại',
      );
    }
    // Điều kiện `revision` giữ chỉ số này đúng là lần công bố đang có hiệu lực.
    const last = doc.releases.length - 1;
    const updated = await this.assessmentModel
      .findOneAndUpdate(
        { _id: doc._id, status: 'released', revision },
        {
          $set: {
            status: 'reviewed',
            releasedAt: null,
            releasedBy: null,
            [`releases.${last}.withdrawnAt`]: new Date(),
            [`releases.${last}.withdrawnBy`]: user.userId,
          },
          $inc: { revision: 1 },
        },
        { new: true },
      )
      .exec();
    if (updated) return this.assessments.view(updated);
    const fresh = await this.assessmentModel.findById(doc._id).exec();
    if (!fresh || !isWithdrawnFrom(fresh, revision)) throw conflict();
    return this.assessments.view(fresh);
  }
}

const released = () =>
  apiError(
    'assessment_released',
    'Bản đánh giá đã công bố, cần rút lại trước khi sửa',
  );

// Lệnh lặp lại chỉ được nhận khi chính nó đã đưa bản ghi tới đây, tức tăng `revision` đúng 1; khác
// thế là bản ghi đã đổi theo cách người gọi chưa thấy (H4).
const requireNext = (doc: Assessment, revision: number): Assessment => {
  if (doc.revision !== revision + 1) throw conflict();
  return doc;
};

// Lệnh rút lại lặp lại (bấm hai lần): bản ghi đang đúng một bước sau bản đã công bố mà người gọi thấy.
const isWithdrawnFrom = (doc: Assessment, revision: number): boolean =>
  doc.status === 'reviewed' &&
  doc.revision === revision + 1 &&
  !!doc.releases[doc.releases.length - 1]?.withdrawnAt;

const conflict = () =>
  apiError(
    'assessment_conflict',
    'Bản đánh giá vừa được người khác sửa, hãy tải lại',
  );

function editCriteria(
  criteria: AssessmentCriterion[],
  edits: PatchCriterionDto[],
): AssessmentCriterion[] {
  const edited = new Map(criteria.map((item) => [item.code, item]));
  for (const edit of edits) {
    const criterion = edited.get(edit.code);
    if (!criterion) {
      throw apiError('unknown_criterion', `Không có tiêu chí "${edit.code}"`);
    }
    edited.set(edit.code, editCriterion(criterion, edit));
  }
  return [...edited.values()];
}

// Chỉ ghi các field `lecturer*` và `aiCommentFlag`; giá trị AI không bao giờ bị ghi đè (spec mục 11.4).
function editCriterion(
  criterion: AssessmentCriterion,
  edit: PatchCriterionDto,
): AssessmentCriterion {
  const next = { ...criterion };
  if (edit.lecturerLevel !== undefined) {
    if (criterion.evidence !== 'review') {
      throw apiError(
        'level_not_allowed',
        `Tiêu chí "${edit.code}" chấm bằng điểm, không bằng mức`,
      );
    }
    next.lecturerLevel = edit.lecturerLevel;
    next.lecturerScore =
      edit.lecturerLevel === null ? null : levelToScore(edit.lecturerLevel);
  }
  if (edit.lecturerScore !== undefined) {
    const score = edit.lecturerScore;
    if (criterion.evidence === 'review') {
      throw apiError(
        'invalid_score',
        `Tiêu chí "${edit.code}" chấm bằng mức, không bằng điểm`,
      );
    }
    if (score !== null && (score < 0 || score > 1)) {
      throw apiError(
        'invalid_score',
        `Điểm của tiêu chí "${edit.code}" phải từ 0 đến 1`,
      );
    }
    next.lecturerScore = score;
  }
  if (edit.lecturerComment !== undefined) {
    next.lecturerComment = edit.lecturerComment;
  }
  if (edit.aiCommentFlag !== undefined) next.aiCommentFlag = edit.aiCommentFlag;
  return next;
}

function editSuggestions(
  suggestions: AssessmentSuggestion[],
  edits: PatchSuggestionDto[],
): AssessmentSuggestion[] {
  const next = suggestions.map((item) => ({ ...item }));
  for (const { index, lecturerText, hidden } of edits) {
    const suggestion = next[index];
    if (!suggestion) {
      throw apiError('unknown_suggestion', `Không có gợi ý thứ ${index}`);
    }
    if (lecturerText !== undefined) suggestion.lecturerText = lecturerText;
    if (hidden !== undefined) suggestion.hidden = hidden;
  }
  return next;
}

// Mô tả chuẩn đầu ra môn lấy từ các hàng đang lưu: chúng chụp theo môn học lúc tạo bản đánh giá.
function recompute(
  doc: Assessment,
  criteria: AssessmentCriterion[],
): OutcomeRow[] {
  return aggregateOutcomes(
    criteria.map((criterion) => ({
      weight: criterion.weight,
      outcomeCodes: criterion.outcomeCodes,
      effectiveScore: effectiveScore(criterion),
    })),
    doc.outcomeDefs,
    doc.outcomeThreshold,
    Object.fromEntries(
      doc.outcomes
        .filter(({ level }) => level === 'course')
        .map(({ code, description }) => [code, description]),
    ),
  );
}
