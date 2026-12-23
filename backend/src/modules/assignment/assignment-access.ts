import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isObjectIdOrHexString } from 'mongoose';
import {
  Assignment,
  AssignmentDocument,
} from 'src/model/schemas/assignment.schema';
import { Role } from 'src/model/schemas/user.schema';

// `req.user` do JwtStrategy.validate (backend/src/modules/strategies/jwt.strategy.ts).
export interface AuthUser {
  userId: string;
  role: Role;
}

const isLecturerOf = (user: AuthUser, assignment: Assignment) =>
  user.role === Role.LECTURE &&
  assignment.lecturerIds.some((id) => String(id) === String(user.userId));

// Quyền theo vai trò và quan hệ với bài (E7): sinh viên chỉ thấy bài `open`;
// giảng viên thấy `open` và bài của mình; admin thấy hết. Ghi: giảng viên của bài hoặc admin.
@Injectable()
export class AssignmentAccess {
  constructor(
    @InjectModel(Assignment.name)
    private readonly assignmentModel: Model<AssignmentDocument>,
  ) {}

  canSee(user: AuthUser, assignment: Assignment): boolean {
    if (user.role === Role.ADMIN) return true;
    if (assignment.status === 'open') return true;
    return isLecturerOf(user, assignment);
  }

  canManage(user: AuthUser, assignment: Assignment): boolean {
    return user.role === Role.ADMIN || isLecturerOf(user, assignment);
  }

  // Id sai dạng, không có hoặc không được thấy → 404.
  async findVisible(user: AuthUser, id: string): Promise<AssignmentDocument> {
    const assignment = isObjectIdOrHexString(id)
      ? await this.assignmentModel.findById(id).exec()
      : null;
    if (!assignment || !this.canSee(user, assignment)) {
      throw new NotFoundException('Assignment not found');
    }
    return assignment;
  }

  // 404 khi không thấy, 403 khi thấy nhưng không được ghi.
  async findManageable(
    user: AuthUser,
    id: string,
  ): Promise<AssignmentDocument> {
    const assignment = await this.findVisible(user, id);
    if (!this.canManage(user, assignment)) {
      throw new ForbiddenException('Không có quyền sửa bài tập lớn này');
    }
    return assignment;
  }
}

// Chạy trước interceptor của multer, nên người không có quyền không đẩy được file vào bộ nhớ.
@Injectable()
export class AssignmentManageGuard implements CanActivate {
  constructor(private readonly access: AssignmentAccess) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    req.assignment = await this.access.findManageable(req.user, req.params.id);
    return true;
  }
}
