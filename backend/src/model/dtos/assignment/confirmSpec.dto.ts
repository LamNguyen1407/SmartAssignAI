import { ArrayMaxSize, IsArray, IsOptional, Matches } from 'class-validator';
import { CodePointLength } from 'src/common/max-code-points';
import { Trim } from 'src/common/trim';
import { PROTECTED_IDENTIFIER } from './updateAssignment.dto';

export class ConfirmSpecDto {
  @IsArray()
  @ArrayMaxSize(200)
  @Matches(PROTECTED_IDENTIFIER, { each: true })
  protectedIdentifiers: string[];

  // Có thì sinh viên thấy đúng chữ này; vắng mặt thì bản nháp vẫn là nháp.
  @IsOptional()
  @Trim()
  @CodePointLength(1, 4000)
  changeSummary?: string;
}
