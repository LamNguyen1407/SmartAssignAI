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
import {
  MAX_CRITERIA_PER_ASSIGNMENT,
  MAX_CRITERION_CODE_LENGTH,
} from 'src/model/schemas/criterion.schema';

const MAX_COMMENT_LENGTH = 2000;
const MAX_SUGGESTION_LENGTH = 1000;
const MAX_SUGGESTIONS = 5; // H2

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
  @CodePointLength(0, MAX_COMMENT_LENGTH)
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
  @CodePointLength(0, MAX_SUGGESTION_LENGTH)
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

// Ký tự điều khiển là dài nhất trong JSON: 6 byte (`\u0001`).
const longestText = (length: number) => '\u0001'.repeat(length);

// Bản sửa lớn nhất H4 cho phép: mọi field của mọi tiêu chí và gợi ý, chữ dài hết mức.
const LARGEST_PATCH: Required<PatchAssessmentDto> = {
  revision: Number.MAX_SAFE_INTEGER,
  criteria: Array(MAX_CRITERIA_PER_ASSIGNMENT).fill({
    code: 'x'.repeat(MAX_CRITERION_CODE_LENGTH),
    lecturerScore: 1.2345678901234567e-300, // số dài nhất
    lecturerLevel: null,
    lecturerComment: longestText(MAX_COMMENT_LENGTH),
    aiCommentFlag: 'wrong',
  }),
  suggestions: Array(MAX_SUGGESTIONS).fill({
    index: MAX_SUGGESTIONS,
    lecturerText: longestText(MAX_SUGGESTION_LENGTH),
    hidden: false,
  }),
};
export const MAX_PATCH_BYTES = Buffer.byteLength(JSON.stringify(LARGEST_PATCH));
