import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { apiError } from 'src/common/api-error';
import { User } from 'src/model/schemas/user.schema';

// Có mã riêng để phân biệt với 401 của guard (chưa đăng nhập, token hết hạn).
export const accountGone = () =>
  apiError('account_gone', 'Tài khoản không còn tồn tại');

// JwtStrategy không đọc `User`, nên access token cũ và request đang bay vẫn ghi được cho một tài
// khoản đã xoá, và khi đó không ai xoá được phần vừa ghi.
@Injectable()
export class AccountService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<User>,
  ) {}

  // Gọi NGAY SAU khi ghi: kiểm trước thì lượt xoá vẫn chen vào giữa được. `undo` chỉ gỡ đúng thứ
  // vừa ghi, vì khi admin xoá tài khoản thì bài nộp cũ được giữ lại.
  async confirmWrite(
    userId: string,
    undo: () => Promise<unknown>,
  ): Promise<void> {
    if (await this.userModel.exists({ _id: userId }).exec()) return;
    await undo();
    throw accountGone();
  }
}
