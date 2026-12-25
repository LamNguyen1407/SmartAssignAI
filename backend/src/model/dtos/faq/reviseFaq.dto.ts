import { OmitType } from '@nestjs/mapped-types';
import { CreateFaqDto } from './createFaq.dto';

export class ReviseFaqDto extends OmitType(CreateFaqDto, [
  'assignmentId',
  'clientKey',
]) {}
