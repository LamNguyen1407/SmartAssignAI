import { ArrayMaxSize, IsArray, Matches } from 'class-validator';
import { PROTECTED_IDENTIFIER } from './updateAssignment.dto';

export class ConfirmSpecDto {
  @IsArray()
  @ArrayMaxSize(200)
  @Matches(PROTECTED_IDENTIFIER, { each: true })
  protectedIdentifiers: string[];
}
