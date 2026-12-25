import { IsBoolean, IsOptional } from 'class-validator';

export class ReembedSpecDto {
  // Vắng mặt là chạy thử: chỉ đếm, không gọi nhà cung cấp embedding.
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;
}
