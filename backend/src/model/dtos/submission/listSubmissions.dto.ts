import { IsIn, IsOptional } from 'class-validator';

export class ListSubmissionsQueryDto {
  // Không kiểm ở đây: service trả 400 `invalid_mode` theo C9.
  mode?: unknown;

  // Có mặt thì chỉ nhận bài của người gọi, với mọi vai trò.
  @IsOptional()
  @IsIn(['true'])
  mine?: 'true';
}
