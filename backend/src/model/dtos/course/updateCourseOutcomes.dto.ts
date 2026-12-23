import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  Matches,
  Min,
  ValidateNested,
} from 'class-validator';
import { CodePointLength } from 'src/common/max-code-points';
import { normalizeOutcomeCode, OUTCOME_CODE_PATTERN } from '../outcome-code';

export class CourseOutcomeDto {
  @Transform(({ value }) => normalizeOutcomeCode(value))
  @Matches(OUTCOME_CODE_PATTERN)
  code: string;

  @CodePointLength(1, 1000)
  description: string;
}

// Thay cả danh sách chuẩn đầu ra của môn.
export class UpdateCourseOutcomesDto {
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => CourseOutcomeDto)
  outcomes: CourseOutcomeDto[];

  @IsInt()
  @Min(0)
  revision: number;
}
