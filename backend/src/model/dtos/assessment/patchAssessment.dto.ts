import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { CodePointLength } from 'src/common/max-code-points';

// Trong cả hai mục: không gửi field thì giữ nguyên, gửi null thì bỏ chỗ đã sửa.
export class PatchCriterionDto {
  @IsString()
  code: string;

  // Khoảng [0, 1] kiểm ở service: trả mã `invalid_score` (H4).
  @IsOptional()
  @IsNumber()
  lecturerScore?: number | null;

  @IsOptional()
  @IsIn([0, 1, 2, 3])
  lecturerLevel?: 0 | 1 | 2 | 3 | null;

  @IsOptional()
  @CodePointLength(0, 2000)
  lecturerComment?: string | null;

  @IsOptional()
  @IsIn(['wrong'])
  aiCommentFlag?: 'wrong' | null;
}

export class PatchSuggestionDto {
  @IsInt()
  @Min(0)
  index: number;

  @IsOptional()
  @CodePointLength(0, 1000)
  lecturerText?: string | null;

  // ValidateIf thay IsOptional: IsOptional cho qua cả null.
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  hidden?: boolean;
}

export class PatchAssessmentDto {
  @IsInt()
  @Min(0)
  revision: number;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PatchCriterionDto)
  criteria?: PatchCriterionDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PatchSuggestionDto)
  suggestions?: PatchSuggestionDto[];
}
