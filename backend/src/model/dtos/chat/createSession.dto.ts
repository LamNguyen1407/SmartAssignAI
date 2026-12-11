import { IsMongoId } from 'class-validator';

export class CreateSessionDto {
  @IsMongoId()
  assignmentId: string;
}
