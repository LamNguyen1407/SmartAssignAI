import { OmitType, PartialType } from '@nestjs/mapped-types';
import { Equals, IsInt, Min } from 'class-validator';
import { CreateCriterionDto } from './createCriterion.dto';

export class UpdateCriterionDto extends PartialType(
  OmitType(CreateCriterionDto, ['code'] as const),
  { skipNullProperties: false },
) {
  // Mã là khoá của tiêu chí trong bản chụp và kết quả chấm, nên không đổi được.
  @Equals(undefined, { message: 'code không đổi được' })
  code?: never;

  @IsInt()
  @Min(0)
  revision: number;
}
