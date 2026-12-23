import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import {
  SUBMISSION_SOURCES,
  SubmissionSource,
} from 'src/model/schemas/submission.schema';

export class ListSubmissionsQueryDto {
  // Không kiểm ở đây: service trả 400 `invalid_mode` theo C9.
  mode?: unknown;

  // Có mặt thì chỉ nhận bài của người gọi, với mọi vai trò.
  @IsOptional()
  @IsIn(['true'])
  mine?: 'true';

  // Ba tham số dưới chỉ có tác dụng với mode=assessment (H4 của M5).
  @IsOptional()
  @IsIn(SUBMISSION_SOURCES)
  source?: SubmissionSource;

  @IsOptional()
  @IsIn(['true'])
  latestOnly?: 'true';

  // Người không quản lý bài nhận nhiều nhất 50 dù xin nhiều hơn.
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number;
}
