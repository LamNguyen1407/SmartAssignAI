import { IsBoolean, IsInt, IsMongoId, IsOptional, Min } from 'class-validator';
import { CodePointLength } from 'src/common/max-code-points';
import { Trim } from 'src/common/trim';

export class CreateFaqDto {
  @IsMongoId()
  assignmentId: string;

  @Trim()
  @CodePointLength(1, 2000)
  question: string;

  @Trim()
  @CodePointLength(1, 8000)
  answer: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  appliesFromVersion?: number;

  // Giảng viên đã xem dấu hiệu dữ liệu cá nhân và vẫn muốn lưu nguyên văn.
  @IsOptional()
  @IsBoolean()
  acknowledgePersonalData?: boolean;
}
