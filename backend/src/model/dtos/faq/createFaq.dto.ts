import { Transform } from 'class-transformer';
import { IsBoolean, IsInt, IsMongoId, IsOptional, Min } from 'class-validator';
import { CodePointLength } from 'src/common/max-code-points';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateFaqDto {
  @IsMongoId()
  assignmentId: string;

  @Transform(trim)
  @CodePointLength(1, 2000)
  question: string;

  @Transform(trim)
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
