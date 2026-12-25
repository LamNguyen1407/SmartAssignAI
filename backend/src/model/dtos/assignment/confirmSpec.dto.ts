import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsOptional,
  Matches,
  ValidateIf,
} from 'class-validator';
import { CodePointLength } from 'src/common/max-code-points';
import { Trim } from 'src/common/trim';
import { PROTECTED_IDENTIFIER } from './updateAssignment.dto';

export class ConfirmSpecDto {
  // Rút tóm tắt không đổi đề nên không cần danh sách này (C11).
  @ValidateIf((dto: ConfirmSpecDto) => dto.withdrawChangeSummary !== true)
  @IsArray()
  @ArrayMaxSize(200)
  @Matches(PROTECTED_IDENTIFIER, { each: true })
  protectedIdentifiers: string[];

  // Có thì sinh viên thấy đúng chữ này; vắng mặt thì bản nháp vẫn là nháp.
  @IsOptional()
  @Trim()
  @CodePointLength(1, 4000)
  changeSummary?: string;

  // `true`: chỉ đưa tóm tắt đã xác nhận về nháp; không đi cùng `changeSummary`.
  @IsOptional()
  @IsBoolean()
  withdrawChangeSummary?: boolean;
}
