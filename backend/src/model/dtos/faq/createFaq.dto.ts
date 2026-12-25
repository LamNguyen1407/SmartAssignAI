import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsMongoId,
  IsOptional,
  IsUUID,
  Min,
} from 'class-validator';
import { CodePointLength } from 'src/common/max-code-points';
import {
  PERSONAL_DATA_KINDS,
  PersonalDataKind,
} from 'src/common/personal-data';
import { Trim } from 'src/common/trim';

export class CreateFaqDto {
  @IsMongoId()
  assignmentId: string;

  @Trim()
  @CodePointLength(1, 2000)
  question: string;

  @Trim()
  @CodePointLength(1, 8000)
  answer: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  appliesFromVersion?: number;

  // Giảng viên đã xem dấu hiệu dữ liệu cá nhân và vẫn muốn lưu nguyên văn.
  @IsOptional()
  @IsBoolean()
  acknowledgePersonalData?: boolean;

  // Các loại giảng viên đã được báo (C14): loại khác xuất hiện thì hỏi lại. Vắng mặt thì lời
  // xác nhận trên áp cho mọi loại.
  @IsOptional()
  @IsArray()
  @IsIn(PERSONAL_DATA_KINDS, { each: true })
  acknowledgedKinds?: PersonalDataKind[];

  // Mỗi lần mở biểu mẫu một khoá: gửi lại cùng khoá trả mục đã tạo (C16).
  @IsOptional()
  @IsUUID()
  clientKey?: string;
}
