import { IsIn, IsMongoId, IsOptional } from 'class-validator';
import { FAQ_STATUSES, FaqStatus } from 'src/model/schemas/faqEntry.schema';

export class ListFaqDto {
  @IsMongoId()
  assignmentId: string;

  @IsOptional()
  @IsIn(FAQ_STATUSES)
  status?: FaqStatus;
}
