import { IsIn, IsOptional } from 'class-validator';

export class ReportQueryDto {
  @IsOptional()
  @IsIn(['draft'])
  include?: 'draft';
}
