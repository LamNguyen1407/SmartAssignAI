import { BadRequestException, Injectable } from '@nestjs/common';
import { isObjectIdOrHexString, Model } from 'mongoose';
import { InjectModel } from '@nestjs/mongoose';
import { User } from 'src/model/schemas/user.schema';
import { ResetToken } from 'src/model/schemas/resetToken.schema';
import { RefreshToken } from 'src/model/schemas/refreshToken.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { Message } from 'src/model/schemas/message.schema';
import { Notification } from 'src/model/schemas/notification.schema';
import { HttpService } from '@nestjs/axios';
import * as bcrypt from 'bcrypt';

// Body không qua DTO: `{"$ne": null}` làm id sẽ khớp mọi người dùng.
function requireUserId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || !isObjectIdOrHexString(id)) {
    throw new BadRequestException('id người dùng không hợp lệ');
  }
}

@Injectable()
export class UserService {
  constructor(
    private readonly httpService: HttpService,
    @InjectModel(User.name) private userModel: Model<User>,
    @InjectModel(ResetToken.name) private resetTokenModel: Model<ResetToken>,
    @InjectModel(RefreshToken.name)
    private refreshTokenModel: Model<RefreshToken>,
    @InjectModel(ChatSession.name) private chatSessionModel: Model<ChatSession>,
    @InjectModel(Message.name) private messageModel: Model<Message>,
    @InjectModel(Notification.name)
    private notificationModel: Model<Notification>,
  ) {}

  async getAllUser(currentUserId?: string) {
    return await this.userModel
      .find({ _id: { $ne: currentUserId } }, { password: 0 })
      .exec();
  }

  async createUser(userSignUpDto: any) {
    const { username, email, password } = userSignUpDto;
    const existingUser = await this.userModel.findOne({
      $or: [{ username }, { email }],
    });
    if (existingUser) {
      throw new BadRequestException('Tài khoản hoặc email đã tồn tại');
    }
    const hashPassword = await bcrypt.hash(password, 10);
    // Chỉ nhận field của form tạo người dùng ở dashboard; đồng ý LLM, isActive,
    // isEmailVerified để schema đặt mặc định.
    const { name, gender, phoneNumber, dateOfBirth, role } = userSignUpDto;
    return this.userModel.create({
      name,
      username,
      email,
      password: hashPassword,
      gender,
      phoneNumber,
      dateOfBirth,
      role,
    });
  }

  // Chỉ nhận field của form sửa người dùng ở dashboard; form không có mật khẩu
  // nên route này không đổi mật khẩu.
  async editUser(userEditDto: any) {
    const { id, name, gender, phoneNumber, dateOfBirth, role } = userEditDto;
    requireUserId(id);
    return await this.userModel.findByIdAndUpdate(
      id,
      { name, gender, phoneNumber, dateOfBirth, role },
      { new: true },
    );
  }

  // Xoá tin nhắn trước phiên và tài khoản sau cùng, nên lỗi giữa chừng thì admin xoá lại được.
  // Bài nộp, bản đánh giá, câu chuyển là dữ liệu lớp học nên ở lại.
  async deleteUser(userData: any) {
    const { id } = userData;
    requireUserId(id);
    try {
      const sessions = await this.chatSessionModel
        .find({ userId: id })
        .select('_id')
        .exec();
      await this.messageModel
        .deleteMany({ sessionId: { $in: sessions.map(({ _id }) => _id) } })
        .exec();
      await this.notificationModel.deleteMany({ userId: id }).exec();
      const deleted = await Promise.all([
        this.resetTokenModel.deleteMany({ userId: id }),
        this.refreshTokenModel.deleteMany({ userId: id }),
        this.chatSessionModel.deleteMany({ userId: id }),
      ]);
      return [await this.userModel.findByIdAndDelete(id), ...deleted];
    } catch (error: any) {
      throw new Error(`Lỗi khi xóa người dùng: ${error.message}`);
    }
  }
}
