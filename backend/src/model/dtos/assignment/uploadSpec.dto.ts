import { IsIn, IsOptional } from 'class-validator';

// Field chữ đi kèm file trong multipart: ngôn ngữ của file chính (mặc định vi).
export class UploadSpecDto {
  @IsOptional()
  @IsIn(['vi', 'en'])
  language?: 'vi' | 'en';
}
