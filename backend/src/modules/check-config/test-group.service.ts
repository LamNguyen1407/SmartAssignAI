import { createHash } from 'crypto';
import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isObjectIdOrHexString } from 'mongoose';
import { apiError } from 'src/common/api-error';
import {
  CHECK_CONFIG_LIMITS,
  CheckConfigLimits,
} from 'src/config/check-config';
import {
  CreateTestGroupDto,
  UpdateTestGroupDto,
} from 'src/model/dtos/check-config/testGroup.dto';
import {
  Assignment,
  AssignmentDocument,
} from 'src/model/schemas/assignment.schema';
import { Criterion } from 'src/model/schemas/criterion.schema';
import {
  TestGroup,
  TestGroupCompare,
  TestGroupKind,
  TestGroupVisibility,
} from 'src/model/schemas/testGroup.schema';
import { AssignmentAccess, AuthUser } from '../assignment/assignment-access';
import { FileStorage } from '../storage/file-storage';
import { requireCompileCommand } from './compile-command';
import { inspectTestGroup, LayoutError } from './zip-layout';
import { ZipError } from './zip-reader';
import { requireZipFile, saveFileWithRecord } from './zip-upload';

export const MAX_TEST_GROUPS = 50;
// Trần cho cả lượt chạy, cộng mọi nhóm của bài (C6); runner kiểm lại.
export const MAX_TOTAL_CASES = 200;
export const MAX_TOTAL_UNCOMPRESSED_BYTES = 104_857_600;

export interface TestGroupView {
  id: string;
  assignmentId: string;
  name: string;
  visibility: TestGroupVisibility;
  kind: TestGroupKind;
  compare: TestGroupCompare;
  compileCommand: string | null;
  effectiveCompileCommand: string | null;
  filename: string;
  size: number;
  caseNames: string[];
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class TestGroupService {
  private readonly logger = new Logger(TestGroupService.name);

  constructor(
    @InjectModel(TestGroup.name)
    private readonly groupModel: Model<TestGroup>,
    @InjectModel(Criterion.name)
    private readonly criterionModel: Model<Criterion>,
    private readonly access: AssignmentAccess,
    private readonly storage: FileStorage,
    @Inject(CHECK_CONFIG_LIMITS) private readonly limits: CheckConfigLimits,
  ) {}

  // Người không quản lý bài chỉ thấy nhóm `public`.
  async list(user: AuthUser, assignment: Assignment): Promise<TestGroupView[]> {
    const assignmentId = String(assignment['_id']);
    const groups = this.access.canManage(user, assignment)
      ? await this.allGroups(assignmentId)
      : await this.publicGroups(assignmentId);
    return groups.map((group) => this.toView(group, assignment));
  }

  // Gồm nhóm ẩn: chỉ cho người quản lý bài và bản chụp đánh giá.
  async allGroups(assignmentId: string): Promise<TestGroup[]> {
    return this.groupModel.find({ assignmentId }).sort({ createdAt: 1 }).exec();
  }

  async publicGroups(assignmentId: string): Promise<TestGroup[]> {
    return this.groupModel
      .find({ assignmentId, visibility: 'public' })
      .sort({ createdAt: 1 })
      .exec();
  }

  async create(
    user: AuthUser,
    assignment: AssignmentDocument,
    file: Express.Multer.File | undefined,
    dto: CreateTestGroupDto,
  ): Promise<TestGroupView> {
    const compileCommand = this.resolveCommand(dto.kind, dto.compileCommand);
    const assignmentId = String(assignment._id);
    const others = await this.groupModel.find({ assignmentId }).exec();
    if (others.length >= MAX_TEST_GROUPS) {
      throw apiError(
        'invalid_test_group',
        `Mỗi bài tối đa ${MAX_TEST_GROUPS} nhóm test`,
      );
    }
    const group = await this.storeZip(
      assignmentId,
      file,
      dto.kind,
      others,
      (stored) =>
        this.groupModel.create({
          assignmentId,
          name: dto.name,
          visibility: dto.visibility ?? 'public',
          kind: dto.kind,
          compileCommand,
          compare: dto.compare,
          createdBy: user.userId,
          ...stored,
        }),
    );
    return this.toView(group, assignment);
  }

  async update(
    assignment: AssignmentDocument,
    groupId: string,
    dto: UpdateTestGroupDto,
  ): Promise<TestGroupView> {
    const group = await this.findGroup(assignment, groupId);
    const changes: Partial<
      Pick<TestGroup, 'name' | 'compare' | 'compileCommand'>
    > = {};
    if (dto.name !== undefined) changes.name = dto.name;
    if (dto.compare !== undefined) changes.compare = dto.compare;
    if (dto.compileCommand !== undefined) {
      changes.compileCommand = this.resolveCommand(
        group.kind,
        dto.compileCommand,
      );
    }
    return this.toView(await this.applyChanges(group, changes), assignment);
  }

  // File cũ giữ lại trong GridFS: job đang chạy còn đọc nó (D21).
  async replaceFile(
    assignment: AssignmentDocument,
    groupId: string,
    file: Express.Multer.File | undefined,
  ): Promise<TestGroupView> {
    const group = await this.findGroup(assignment, groupId);
    const assignmentId = String(assignment._id);
    const others = await this.groupModel
      .find({ assignmentId, _id: { $ne: group._id } })
      .exec();
    const updated = await this.storeZip(
      assignmentId,
      file,
      group.kind,
      others,
      (stored) => this.applyChanges(group, stored),
    );
    return this.toView(updated, assignment);
  }

  async remove(assignment: AssignmentDocument, groupId: string): Promise<void> {
    const group = await this.findGroup(assignment, groupId);
    const criteria = await this.criterionModel
      .find({ assignmentId: String(assignment._id), evidence: 'tests' })
      .exec();
    const users = criteria.filter((criterion) =>
      (criterion.config.groups as string[]).includes(String(group._id)),
    );
    if (users.length > 0) {
      throw apiError(
        'test_group_in_use',
        `Có tiêu chí đang dùng nhóm test này: ${users.map((c) => c.code).join(', ')}`,
      );
    }
    await this.groupModel.findByIdAndDelete(group._id).exec();
  }

  toView(group: TestGroup, assignment: Assignment): TestGroupView {
    const { createdAt, updatedAt } = group as TestGroup & {
      createdAt: Date;
      updatedAt: Date;
    };
    return {
      id: String(group._id),
      assignmentId: String(group.assignmentId),
      name: group.name,
      visibility: group.visibility,
      kind: group.kind,
      compare: group.compare,
      compileCommand: group.compileCommand,
      effectiveCompileCommand:
        group.compileCommand ?? assignment.compileCommand,
      filename: group.filename,
      size: group.size,
      caseNames: [...group.caseNames],
      createdAt,
      updatedAt,
    };
  }

  // Lọc theo assignmentId: groupId của bài khác → 404 (IDOR).
  private async findGroup(
    assignment: AssignmentDocument,
    groupId: string,
  ): Promise<TestGroup> {
    const group = isObjectIdOrHexString(groupId)
      ? await this.groupModel
          .findOne({ _id: groupId, assignmentId: String(assignment._id) })
          .exec()
      : null;
    if (!group) throw new NotFoundException('Test group not found');
    return group;
  }

  private async applyChanges(
    group: TestGroup,
    changes: Partial<TestGroup>,
  ): Promise<TestGroup> {
    const updated = await this.groupModel
      .findOneAndUpdate({ _id: group._id }, { $set: changes }, { new: true })
      .exec();
    if (!updated) throw new NotFoundException('Test group not found');
    return updated;
  }

  // Lệnh của bài không biên dịch driver, nên nhóm `driver` phải có lệnh riêng.
  private resolveCommand(
    kind: TestGroupKind,
    command: string | null | undefined,
  ): string | null {
    if (command?.trim()) return requireCompileCommand(command);
    if (kind === 'driver') {
      throw apiError(
        'invalid_test_group',
        'Nhóm driver phải có lệnh biên dịch riêng',
      );
    }
    return null;
  }

  // Kiểm zip và trần của cả bài, lưu zip, rồi ghi bản ghi bằng các field của file.
  private async storeZip(
    assignmentId: string,
    file: Express.Multer.File | undefined,
    kind: TestGroupKind,
    others: TestGroup[],
    writeRecord: (stored: {
      storageId: string;
      filename: string;
      size: number;
      sha256: string;
      caseNames: string[];
      uncompressedSize: number;
    }) => Promise<TestGroup>,
  ): Promise<TestGroup> {
    const { filename, data } = requireZipFile(file);
    const { caseNames, uncompressedSize } = this.inspect(data, kind);

    const totalCases = others.reduce(
      (sum, group) => sum + group.caseNames.length,
      caseNames.length,
    );
    if (totalCases > MAX_TOTAL_CASES) {
      throw apiError(
        'invalid_test_group',
        `Mọi nhóm test của bài cộng lại tối đa ${MAX_TOTAL_CASES} case (đang là ${totalCases})`,
      );
    }
    const totalBytes = others.reduce(
      (sum, group) => sum + group.uncompressedSize,
      uncompressedSize,
    );
    if (totalBytes > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw apiError(
        'invalid_test_group',
        `Mọi nhóm test của bài cộng lại tối đa ${MAX_TOTAL_UNCOMPRESSED_BYTES} byte sau khi giải nén (đang là ${totalBytes})`,
      );
    }

    return saveFileWithRecord(
      this.storage,
      this.logger,
      { filename, data, metadata: { assignmentId, kind: 'test-group' } },
      (storageId) =>
        writeRecord({
          storageId,
          filename,
          size: data.length,
          sha256: createHash('sha256').update(data).digest('hex'),
          caseNames,
          uncompressedSize,
        }),
    );
  }

  private inspect(data: Buffer, kind: TestGroupKind) {
    try {
      return inspectTestGroup(data, kind, {
        maxEntries: this.limits.zipMaxEntries,
        maxUncompressedBytes: this.limits.zipMaxUncompressedBytes,
      });
    } catch (error) {
      if (error instanceof ZipError) {
        throw apiError('invalid_zip', error.message);
      }
      if (error instanceof LayoutError) {
        throw apiError('invalid_test_group', error.message);
      }
      throw error;
    }
  }
}
