import { CodePointLength } from 'src/common/max-code-points';
import { Trim } from 'src/common/trim';

export class CloseEscalationDto {
  @Trim()
  @CodePointLength(1, 1000)
  note: string;
}
