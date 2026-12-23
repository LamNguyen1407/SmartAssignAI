import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsNumber,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { CodePointLength } from 'src/common/max-code-points';
import {
  normalizeOutcomeCode,
  normalizeOutcomeCodes,
  OUTCOME_CODE_PATTERN,
} from '../outcome-code';

export class AssignmentOutcomeDto {
  @Transform(({ value }) => normalizeOutcomeCode(value))
  @Matches(OUTCOME_CODE_PATTERN)
  code: string;

  @CodePointLength(1, 1000)
  description: string;

  @Transform(({ value }) => normalizeOutcomeCodes(value))
  @IsArray()
  @ArrayMaxSize(20)
  @Matches(OUTCOME_CODE_PATTERN, { each: true })
  courseOutcomeCodes: string[];
}

// Thay cả khối chuẩn đầu ra của đề; không gửi ngưỡng thì giữ ngưỡng đang lưu.
export class PutAssignmentOutcomesDto {
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => AssignmentOutcomeDto)
  outcomes: AssignmentOutcomeDto[];

  // ValidateIf thay IsOptional: IsOptional cho qua cả null.
  @ValidateIf((o) => o.outcomeThreshold !== undefined)
  @IsNumber()
  @Min(0)
  @Max(1)
  outcomeThreshold?: number;

  @IsInt()
  @Min(0)
  revision: number;
}
