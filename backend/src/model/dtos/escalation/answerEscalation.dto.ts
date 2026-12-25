import { OmitType } from '@nestjs/mapped-types';
import { IsOptional } from 'class-validator';
import { CodePointLength } from 'src/common/max-code-points';
import { Trim } from 'src/common/trim';
import { CreateFaqDto } from '../faq/createFaq.dto';

export class AnswerEscalationDto extends OmitType(CreateFaqDto, [
  'assignmentId',
  'clientKey',
  'question',
]) {
  // Vắng mặt thì FAQ dùng câu hỏi gốc.
  @IsOptional()
  @Trim()
  @CodePointLength(1, 2000)
  question?: string;
}
