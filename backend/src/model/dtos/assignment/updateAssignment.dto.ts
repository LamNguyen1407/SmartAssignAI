import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsMongoId,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';
import {
  ASSIGNMENT_STATUSES,
  AssignmentStatus,
} from 'src/model/schemas/assignment.schema';

// Tên định danh được bảo vệ (hợp đồng K5): bắt đầu bằng chữ hoặc `_`, tối đa 64 ký tự.
export const PROTECTED_IDENTIFIER = /^[A-Za-z_]\w{0,63}$/;

export class UpdateAssignmentDto {
  @IsOptional()
  @IsString()
  @Length(1, 200)
  title?: string;

  @IsOptional()
  @IsIn(ASSIGNMENT_STATUSES)
  status?: AssignmentStatus;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @Matches(PROTECTED_IDENTIFIER, { each: true })
  protectedIdentifiers?: string[];

  @IsOptional()
  @IsArray()
  @IsMongoId({ each: true })
  lecturerIds?: string[];
}
