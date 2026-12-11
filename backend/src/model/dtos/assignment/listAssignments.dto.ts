import { IsIn, IsMongoId, IsOptional } from 'class-validator';
import {
  ASSIGNMENT_STATUSES,
  AssignmentStatus,
} from 'src/model/schemas/assignment.schema';

export class ListAssignmentsQueryDto {
  @IsOptional()
  @IsMongoId()
  courseId?: string;

  @IsOptional()
  @IsIn(ASSIGNMENT_STATUSES)
  status?: AssignmentStatus;
}
