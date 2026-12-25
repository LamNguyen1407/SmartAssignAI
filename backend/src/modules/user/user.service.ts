import { BadRequestException, Injectable } from '@nestjs/common';
import { Model } from 'mongoose';
import { InjectModel } from '@nestjs/mongoose';
import {
  CreateUserDto,
  DeleteUserDto,
  EditUserDto,
} from 'src/model/dtos/user/adminUser.dto';
import { User } from 'src/model/schemas/user.schema';
import { ResetToken } from 'src/model/schemas/resetToken.schema';
import { RefreshToken } from 'src/model/schemas/refreshToken.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { Message } from 'src/model/schemas/message.schema';
import { Notification } from 'src/model/schemas/notification.schema';
import { isDuplicateKeyError } from 'src/common/mongo-errors';
import { HttpService } from '@nestjs/axios';
import * as bcrypt from 'bcrypt';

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

  async createUser(userSignUpDto: CreateUserDto) {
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
    const user = await this.userModel
      .create({
        name,
        username,
        email,
        password: hashPassword,
        gender,
        phoneNumber,
        dateOfBirth,
        role,
      })
      .catch((error) => {
        // Hai lần tạo cùng lúc. Lỗi của MongoDB chứa email nên không để nó vào log.
        if (!isDuplicateKeyError(error)) throw error;
        throw new BadRequestException('Tài khoản hoặc email đã tồn tại');
      });
    const { password: _, ...userWithoutPassword } = user.toObject();
    return userWithoutPassword;
  }

  // Chỉ nhận field của form sửa người dùng ở dashboard; form không có mật khẩu
  // nên route này không đổi mật khẩu.
  async editUser(userEditDto: EditUserDto) {
    const { id, name, gender, phoneNumber, dateOfBirth, role } = userEditDto;
    return await this.userModel.findByIdAndUpdate(
      id,
      { name, gender, phoneNumber, dateOfBirth, role },
      { new: true, projection: { password: 0 } },
    );
  }

  // Tài khoản mất sau cùng, nên lỗi giữa chừng thì admin xoá lại được.
  // Bài nộp, bản đánh giá, câu chuyển là dữ liệu lớp học nên ở lại.
  async deleteUser({ id }: DeleteUserDto) {
    try {
      const deleted = await this.erasePersonalData(id);
      const user = await this.userModel
        .findByIdAndDelete(id, { projection: { password: 0 } })
        .exec();
      // Request đang bay có thể vừa ghi xong khi tài khoản còn đó (như `UserDataService.erase`).
      await this.erasePersonalData(id);
      return [user, ...deleted];
    } catch (error: any) {
      throw new Error(`Lỗi khi xóa người dùng: ${error.message}`);
    }
  }

  private async erasePersonalData(id: string) {
    const sessions = await this.chatSessionModel
      .find({ userId: id })
      .select('_id')
      .exec();
    const eraseMessages = () =>
      this.messageModel
        .deleteMany({ sessionId: { $in: sessions.map(({ _id }) => _id) } })
        .exec();
    await eraseMessages();
    await this.notificationModel.deleteMany({ userId: id }).exec();
    const deleted = await Promise.all([
      this.resetTokenModel.deleteMany({ userId: id }),
      this.refreshTokenModel.deleteMany({ userId: id }),
      this.chatSessionModel.deleteMany({ userId: id }),
    ]);
    // Câu trả lời đang phát có thể vừa được lưu trước khi phiên mất.
    await eraseMessages();
    return deleted;
  }
}
