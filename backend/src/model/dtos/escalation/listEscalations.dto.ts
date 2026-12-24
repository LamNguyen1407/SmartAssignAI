import { IsIn, IsMongoId, IsOptional } from 'class-validator';
import {
  ESCALATION_STATUSES,
  EscalationStatus,
} from 'src/model/schemas/escalation.schema';

export class ListEscalationsDto {
  @IsOptional()
  @IsMongoId()
  assignmentId?: string;

  @IsOptional()
  @IsIn(ESCALATION_STATUSES)
  status?: EscalationStatus;
}
