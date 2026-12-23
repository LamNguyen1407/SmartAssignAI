import { Transform } from 'class-transformer';
import { IsIn, IsOptional } from 'class-validator';
import { CodePointLength } from 'src/common/max-code-points';
import {
  FEEDBACK_RATINGS,
  FeedbackRating,
} from 'src/model/schemas/message.schema';

export class FeedbackDto {
  @IsIn(FEEDBACK_RATINGS)
  rating: FeedbackRating;

  // Chuỗi rỗng sau khi trim nghĩa là không có lý do.
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsOptional()
  @CodePointLength(0, 500)
  reason?: string;
}
