import { Transform } from 'class-transformer';
import { CodePointLength } from 'src/common/max-code-points';

export class UpdateDraftDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @CodePointLength(1, 20000)
  editedText: string;
}
