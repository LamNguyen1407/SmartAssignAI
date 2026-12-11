import { Transform } from 'class-transformer';
import { IsString } from 'class-validator';
import { CodePointLength } from 'src/common/max-code-points';

export class AskQuestionDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @CodePointLength(1, 2000)
  question: string;
}
