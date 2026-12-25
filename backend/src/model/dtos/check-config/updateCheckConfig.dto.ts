import { Type } from 'class-transformer';
import {
  IsArray,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { COMPILE_COMMAND_MAX_LENGTH } from 'src/modules/check-config/compile-command';

export class RulesDto {
  @IsArray()
  @IsString({ each: true })
  allowedIncludes: string[];

  @IsArray()
  @IsString({ each: true })
  bannedPatterns: string[];
}

// Thay cả khối cấu hình; luật ngữ nghĩa (C7, C8) kiểm ở CheckConfigService.
export class UpdateCheckConfigDto {
  @ValidateIf((o) => o.compileCommand !== null)
  @IsString()
  @MaxLength(COMPILE_COMMAND_MAX_LENGTH)
  compileCommand: string | null;

  @IsArray()
  @IsString({ each: true })
  submitFiles: string[];

  // IsObject: ValidateNested bỏ qua giá trị thiếu và nhận mảng rỗng.
  @IsObject()
  @ValidateNested()
  @Type(() => RulesDto)
  rules: RulesDto;

  // Số đang thấy; vắng (client cũ) thì ghi đè.
  @IsOptional()
  @IsInt()
  @Min(0)
  revision?: number;
}
