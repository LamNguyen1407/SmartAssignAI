import { IsMongoId } from 'class-validator';

export class LinkEscalationDto {
  @IsMongoId()
  faqEntryId: string;
}
