import {
  ForbiddenException,
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isObjectIdOrHexString } from 'mongoose';
import { apiError } from 'src/common/api-error';
import { CreateAssignmentDto } from 'src/model/dtos/assignment/createAssignment.dto';
import { ListAssignmentsQueryDto } from 'src/model/dtos/assignment/listAssignments.dto';
import { UpdateAssignmentDto } from 'src/model/dtos/assignment/updateAssignment.dto';
import {
  Assignment,
  AssignmentDocument,
} from 'src/model/schemas/assignment.schema';
import { Course, CourseDocument } from 'src/model/schemas/course.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import { Role, User } from 'src/model/schemas/user.schema';
import { AssignmentAccess, AuthUser } from './assignment-access';

export interface AssignmentView {
  id: string;
  courseId: string;
  courseName: string;
  semester: string;
  index: number;
  title: string;
  status: string;
  lecturerIds: string[];
  protectedIdentifiers: string[];
  currentSpecId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const MONGO_DUPLICATE_KEY = 11000;

@Injectable()
export class AssignmentService {
  constructor(
    @InjectModel(Assignment.name)
    private readonly assignmentModel: Model<AssignmentDocument>,
    @InjectModel(Course.name)
    private readonly courseModel: Model<CourseDocument>,
    @InjectModel(User.name) private readonly userModel: Model<User>,
    @InjectModel(DocumentFile.name)
    private readonly fileModel: Model<DocumentFile>,
    private readonly access: AssignmentAccess,
  ) {}

  async list(
    user: AuthUser,
    query: ListAssignmentsQueryDto,
  ): Promise<AssignmentView[]> {
    const filter: Record<string, unknown> = {};
    if (query.courseId) filter.courseId = query.courseId;
    if (query.status) filter.status = query.status;
    if (user.role === Role.USER) {
      if (query.status && query.status !== 'open') return [];
      filter.status = 'open';
    } else if (user.role === Role.LECTURE) {
      filter.$or = [{ status: 'open' }, { lecturerIds: user.userId }];
    }
    const assignments = await this.assignmentModel
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .exec();
    const names = await this.courseNames(assignments);
    return assignments.map((a) =>
      this.toView(a, names.get(String(a.courseId))),
    );
  }

  async get(user: AuthUser, id: string) {
    const assignment = await this.access.findVisible(user, id);
    const [view, currentSpec] = await Promise.all([
      this.toViewWithCourse(assignment),
      this.currentSpec(assignment),
    ]);
    return { ...view, currentSpec };
  }

  async create(user: AuthUser, dto: CreateAssignmentDto) {
    const course = await this.courseModel.findById(dto.courseId).exec();
    if (!course) throw new NotFoundException('Course not found');

    let lecturerIds: string[];
    if (user.role === Role.LECTURE) {
      if (dto.lecturerIds !== undefined) {
        throw new ForbiddenException('Chỉ admin được đặt giảng viên phụ trách');
      }
      lecturerIds = [user.userId];
    } else {
      lecturerIds = [...new Set(dto.lecturerIds ?? [])];
      await this.assertLecturers(lecturerIds);
    }

    const key = {
      courseId: dto.courseId,
      semester: dto.semester,
      index: dto.index,
    };
    if (await this.assignmentModel.exists(key).exec()) {
      throw this.duplicate();
    }
    try {
      const saved = await new this.assignmentModel({
        ...key,
        title: dto.title,
        lecturerIds,
        status: 'draft',
        protectedIdentifiers: [],
        currentSpecId: null,
        specVersionSeq: 0,
      }).save();
      return this.toView(saved, course.name);
    } catch (error) {
      if ((error as { code?: number }).code === MONGO_DUPLICATE_KEY) {
        throw this.duplicate();
      }
      throw error;
    }
  }

  async update(
    user: AuthUser,
    assignment: AssignmentDocument,
    dto: UpdateAssignmentDto,
  ) {
    if (dto.lecturerIds !== undefined) {
      if (user.role !== Role.ADMIN) {
        throw new ForbiddenException('Chỉ admin được đặt giảng viên phụ trách');
      }
      await this.assertLecturers(dto.lecturerIds);
    }
    if (dto.status === 'open' && !assignment.currentSpecId) {
      throw apiError(
        'spec_not_confirmed',
        'Cần xác nhận một phiên bản đề trước khi mở bài cho sinh viên',
      );
    }
    const update: Record<string, unknown> = {};
    for (const key of [
      'title',
      'status',
      'protectedIdentifiers',
      'lecturerIds',
    ] as const) {
      if (dto[key] !== undefined) update[key] = dto[key];
    }
    const closing =
      assignment.status === 'open' && dto.status && dto.status !== 'open';
    const updated =
      (closing && (await this.closeOnToldSpec(assignment, update))) ||
      (await this.assignmentModel
        .findByIdAndUpdate(
          assignment._id,
          closing ? { ...update, lastOpenSpecId: null } : update,
          { new: true },
        )
        .exec());
    if (!updated) throw new NotFoundException('Assignment not found');
    return this.toViewWithCourse(updated);
  }

  // Đóng bài và ghi đề sinh viên đã biết (C12). Trả null, không ghi gì, khi đề còn nợ thông báo
  // hoặc vừa có người đổi đề: không ghi thì lần mở lại cùng lắm báo thừa, ghi nhầm thì sinh viên
  // không bao giờ được báo.
  private async closeOnToldSpec(
    { _id, currentSpecId }: AssignmentDocument,
    update: Record<string, unknown>,
  ): Promise<AssignmentDocument | null> {
    const told = await this.fileModel
      .exists({ _id: currentSpecId, noticeDueSince: null })
      .exec();
    if (!told) return null;
    return this.assignmentModel
      .findOneAndUpdate(
        { _id, status: 'open', currentSpecId },
        { ...update, lastOpenSpecId: currentSpecId },
        { new: true },
      )
      .exec();
  }

  async toViewWithCourse(assignment: Assignment): Promise<AssignmentView> {
    const names = await this.courseNames([assignment]);
    return this.toView(assignment, names.get(String(assignment.courseId)));
  }

  toView(assignment: Assignment, courseName: string): AssignmentView {
    const a = assignment as Assignment & { _id: unknown } & {
      createdAt: Date;
      updatedAt: Date;
    };
    return {
      id: String(a._id),
      courseId: String(a.courseId),
      courseName,
      semester: a.semester,
      index: a.index,
      title: a.title,
      status: a.status,
      lecturerIds: a.lecturerIds.map(String),
      protectedIdentifiers: [...a.protectedIdentifiers],
      currentSpecId: a.currentSpecId ? String(a.currentSpecId) : null,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
    };
  }

  private async currentSpec(assignment: Assignment) {
    if (!assignment.currentSpecId) return null;
    const file = await this.fileModel
      .findById(assignment.currentSpecId)
      .select('-versionDiff') // có thể tới hàng trăm KB, ở đây không dùng
      .exec();
    if (!file) return null;
    return {
      documentId: String(file._id),
      version: file.version,
      format: file.format,
      filename: file.filename,
      // Bản nháp không bao giờ tới sinh viên (K21).
      ...(file.changeSummary?.status === 'confirmed'
        ? { changeSummary: file.changeSummary.text }
        : {}),
    };
  }

  private async courseNames(assignments: Assignment[]) {
    const ids = [...new Set(assignments.map((a) => String(a.courseId)))];
    if (ids.length === 0) return new Map<string, string>();
    const courses = await this.courseModel.find({ _id: { $in: ids } }).exec();
    return new Map(courses.map((c) => [String(c._id), c.name]));
  }

  private async assertLecturers(ids: string[]) {
    if (ids.length === 0) return;
    if (!ids.every((id) => isObjectIdOrHexString(id))) {
      throw new BadRequestException('lecturerIds không hợp lệ');
    }
    const found = await this.userModel
      .find({ _id: { $in: ids }, role: Role.LECTURE })
      .exec();
    if (found.length !== ids.length) {
      throw new BadRequestException(
        'Mọi lecturerIds phải là người dùng có vai trò giảng viên',
      );
    }
  }

  private duplicate() {
    return apiError(
      'assignment_exists',
      'Bài tập lớn này (môn, học kỳ, số thứ tự) đã tồn tại',
    );
  }
}
