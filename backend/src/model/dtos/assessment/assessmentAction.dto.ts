import { IsInt, Min } from 'class-validator';

// Duyệt, công bố, rút lại: gửi lại `revision` đang thấy.
export class AssessmentActionDto {
  @IsInt()
  @Min(0)
  revision: number;
}
