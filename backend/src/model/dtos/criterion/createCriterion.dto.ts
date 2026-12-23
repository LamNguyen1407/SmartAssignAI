import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNumber,
  IsObject,
  IsPositive,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { CodePointLength } from 'src/common/max-code-points';
import {
  EVIDENCE_TYPES,
  EvidenceType,
  MAX_CRITERION_CODE_LENGTH,
} from 'src/model/schemas/criterion.schema';
import { normalizeOutcomeCodes, OUTCOME_CODE_PATTERN } from '../outcome-code';

// Thay IsOptional: IsOptional cho qua cả null.
const IfSent = () => ValidateIf((_, value) => value !== undefined);

// CriterionInput của H4. `levels` và `config` phụ thuộc `evidence`: kiểm ở validateCriterionShape.
export class CreateCriterionDto {
  @Matches(new RegExp(`^[A-Za-z0-9._-]{1,${MAX_CRITERION_CODE_LENGTH}}$`))
  code: string;

  @CodePointLength(1, 200)
  title: string;

  @IfSent()
  @CodePointLength(0, 2000)
  description?: string;

  @IsIn(EVIDENCE_TYPES)
  evidence: EvidenceType;

  @IfSent()
  @IsArray()
  @CodePointLength(1, 300, { each: true })
  levels?: string[];

  @Transform(({ value }) => normalizeOutcomeCodes(value))
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(30)
  @Matches(OUTCOME_CODE_PATTERN, { each: true })
  outcomeCodes: string[];

  @IsObject()
  config: Record<string, unknown>;

  @IfSent()
  @IsArray()
  @ArrayMaxSize(20)
  @Matches(/^\d+(\.\d+)*$/, { each: true })
  specSections?: string[];

  @IfSent()
  @IsNumber()
  @IsPositive()
  @Max(100)
  weight?: number;

  @IfSent()
  @IsNumber()
  @Min(0)
  @Max(1)
  threshold?: number;
}
