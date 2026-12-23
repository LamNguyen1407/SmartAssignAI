import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isObjectIdOrHexString } from 'mongoose';
import { apiError } from 'src/common/api-error';
import { revisionFilter } from 'src/common/revision-filter';
import { CreateCriterionDto } from 'src/model/dtos/criterion/createCriterion.dto';
import { UpdateCriterionDto } from 'src/model/dtos/criterion/updateCriterion.dto';
import { Assignment } from 'src/model/schemas/assignment.schema';
import {
  Criterion,
  EvidenceType,
  MAX_CRITERIA_PER_ASSIGNMENT,
  REVIEW_LEVEL_COUNT,
} from 'src/model/schemas/criterion.schema';
import { TestGroup } from 'src/model/schemas/testGroup.schema';
import { AssignmentAccess, AuthUser } from '../assignment/assignment-access';
import { CriterionShape, validateCriterionShape } from './criterion-rules';

const MONGO_DUPLICATE_KEY = 11000;

const SHAPE_MESSAGES = {
  invalid_levels: `Tiêu chí review cần đúng ${REVIEW_LEVEL_COUNT} mức, loại khác không có mức`,
  invalid_config: 'Cấu hình không đúng với loại bằng chứng của tiêu chí',
};

const EDITABLE_FIELDS = [
  'title',
  'description',
  'evidence',
  'levels',
  'outcomeCodes',
  'config',
  'specSections',
  'weight',
  'threshold',
] as const;

export interface CriterionView {
  id: string;
  assignmentId: string;
  code: string;
  title: string;
  description: string;
  evidence: EvidenceType;
  levels: string[];
  outcomeCodes: string[];
  config: Record<string, unknown>;
  specSections: string[];
  weight: number;
  threshold: number;
  revision: number;
  createdAt: Date;
  updatedAt: Date;
}

export function toCriterionView(criterion: Criterion): CriterionView {
  const { createdAt, updatedAt } = criterion as Criterion & {
    createdAt: Date;
    updatedAt: Date;
  };
  return {
    id: String(criterion._id),
    assignmentId: String(criterion.assignmentId),
    code: criterion.code,
    title: criterion.title,
    description: criterion.description,
    evidence: criterion.evidence,
    levels: [...criterion.levels],
    outcomeCodes: [...criterion.outcomeCodes],
    config: criterion.config,
    specSections: [...criterion.specSections],
    weight: criterion.weight,
    threshold: criterion.threshold,
    revision: criterion.revision,
    createdAt,
    updatedAt,
  };
}

@Injectable()
export class CriterionService {
  constructor(
    @InjectModel(Criterion.name)
    private readonly criterionModel: Model<Criterion>,
    @InjectModel(TestGroup.name)
    private readonly groupModel: Model<TestGroup>,
    private readonly access: AssignmentAccess,
  ) {}

  async list(user: AuthUser, assignmentId: string): Promise<CriterionView[]> {
    await this.access.findManageable(user, assignmentId);
    return this.listForSnapshot(assignmentId);
  }

  // Không kiểm quyền: nơi gọi đã kiểm quyền trên bài.
  async listForSnapshot(assignmentId: string): Promise<CriterionView[]> {
    const criteria = await this.criterionModel
      .find({ assignmentId })
      .sort({ code: 1 })
      .exec();
    return criteria.map(toCriterionView);
  }

  async create(
    user: AuthUser,
    assignmentId: string,
    dto: CreateCriterionDto,
  ): Promise<CriterionView> {
    const assignment = await this.access.findManageable(user, assignmentId);
    await this.assertValid(assignment, {
      evidence: dto.evidence,
      levels: dto.levels ?? [],
      config: dto.config,
      outcomeCodes: dto.outcomeCodes,
    });
    const count = await this.criterionModel
      .countDocuments({ assignmentId })
      .exec();
    if (count >= MAX_CRITERIA_PER_ASSIGNMENT) {
      throw apiError(
        'too_many_criteria',
        `Mỗi bài tối đa ${MAX_CRITERIA_PER_ASSIGNMENT} tiêu chí`,
      );
    }
    try {
      const criterion = await this.criterionModel.create({
        assignmentId,
        code: dto.code,
        ...sentFields(dto),
      });
      return toCriterionView(criterion);
    } catch (error) {
      if ((error as { code?: number }).code === MONGO_DUPLICATE_KEY) {
        throw apiError('criterion_exists', 'Bài đã có tiêu chí mang mã này');
      }
      throw error;
    }
  }

  async update(
    user: AuthUser,
    criterionId: string,
    dto: UpdateCriterionDto,
  ): Promise<CriterionView> {
    const { criterion, assignment } = await this.findManageable(
      user,
      criterionId,
    );
    // So trước mọi kiểm tra tham chiếu: người gửi bản cũ phải nhận edit_conflict (D52).
    if (dto.revision !== (criterion.revision ?? 0)) throw editConflict();
    await this.assertValid(assignment, {
      evidence: dto.evidence ?? criterion.evidence,
      levels: dto.levels ?? criterion.levels,
      config: dto.config ?? criterion.config,
      outcomeCodes: dto.outcomeCodes ?? criterion.outcomeCodes,
    });
    const updated = await this.criterionModel
      .findOneAndUpdate(
        { _id: criterion._id, revision: revisionFilter(dto.revision) },
        { $set: sentFields(dto), $inc: { revision: 1 } },
        { new: true },
      )
      .exec();
    if (updated) return toCriterionView(updated);
    if (!(await this.criterionModel.exists({ _id: criterion._id }).exec())) {
      throw new NotFoundException('Criterion not found');
    }
    throw editConflict();
  }

  async remove(user: AuthUser, criterionId: string): Promise<void> {
    const { criterion } = await this.findManageable(user, criterionId);
    await this.criterionModel.findByIdAndDelete(criterion._id).exec();
  }

  private async findManageable(user: AuthUser, criterionId: string) {
    const criterion = isObjectIdOrHexString(criterionId)
      ? await this.criterionModel.findById(criterionId).exec()
      : null;
    if (!criterion) throw new NotFoundException('Criterion not found');
    const assignment = await this.access.findManageable(
      user,
      String(criterion.assignmentId),
    );
    return { criterion, assignment };
  }

  // Hình dạng theo loại bằng chứng, rồi mọi mã và id phải thuộc chính bài này.
  private async assertValid(
    assignment: Assignment,
    input: CriterionShape & { outcomeCodes: string[] },
  ): Promise<void> {
    const problem = validateCriterionShape(input);
    if (problem) throw apiError(problem.code, SHAPE_MESSAGES[problem.code]);

    const outcomes = new Set(assignment.outcomes.map(({ code }) => code));
    const unknown = input.outcomeCodes.filter((code) => !outcomes.has(code));
    if (unknown.length > 0) {
      throw apiError(
        'unknown_outcome',
        `Đề chưa khai báo chuẩn đầu ra: ${unknown.join(', ')}`,
      );
    }
    if (input.evidence !== 'tests') return;
    const groups = await this.groupModel
      .find({ assignmentId: String(assignment['_id']) })
      .select('_id')
      .exec();
    const ids = new Set(groups.map((group) => String(group._id)));
    if (!(input.config.groups as string[]).every((id) => ids.has(id))) {
      throw apiError(
        'unknown_test_group',
        'Có nhóm test không thuộc bài tập lớn này',
      );
    }
  }
}

const editConflict = () =>
  apiError('edit_conflict', 'Tiêu chí vừa được người khác sửa, hãy tải lại');

function sentFields(dto: CreateCriterionDto | UpdateCriterionDto) {
  return Object.fromEntries(
    EDITABLE_FIELDS.filter((field) => dto[field] !== undefined).map((field) => [
      field,
      dto[field],
    ]),
  );
}
