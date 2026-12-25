import { BadRequestException, Injectable } from '@nestjs/common';
import { isObjectIdOrHexString, Model } from 'mongoose';
import { InjectModel } from '@nestjs/mongoose';
import { User } from 'src/model/schemas/user.schema';
import { ResetToken } from 'src/model/schemas/resetToken.schema';
import { RefreshToken } from 'src/model/schemas/refreshToken.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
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
  ) {}

  async getAllUser(currentUserId?: string) {
    return await this.userModel
      .find({ _id: { $ne: currentUserId } }, { password: 0 })
      .exec();
  }

  async createUser(userSignUpDto: any) {
    const { username, email, password } = userSignUpDto;
    // Có `@` trong tên đăng nhập thì tên có thể trùng email của người khác.
    if (
      typeof username !== 'string' ||
      username.includes('@') ||
      typeof email !== 'string'
    ) {
      throw new BadRequestException('Tài khoản hoặc email không hợp lệ');
    }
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
    const user = await this.userModel.create({
      name,
      username,
      email,
      password: hashPassword,
      gender,
      phoneNumber,
      dateOfBirth,
      role,
    });
    const { password: _, ...userWithoutPassword } = user.toObject();
    return userWithoutPassword;
  }

  // Chỉ nhận field của form sửa người dùng ở dashboard; form không có mật khẩu
  // nên route này không đổi mật khẩu.
  async editUser(userEditDto: any) {
    const { id, name, gender, phoneNumber, dateOfBirth, role } = userEditDto;
    requireUserId(id);
    return await this.userModel.findByIdAndUpdate(
      id,
      { name, gender, phoneNumber, dateOfBirth, role },
      { new: true, projection: { password: 0 } },
    );
  }

  async deleteUser(userData: any) {
    const { id } = userData;
    requireUserId(id);
    try {
      return await Promise.all([
        this.userModel.findByIdAndDelete(id, { projection: { password: 0 } }),
        this.resetTokenModel.deleteMany({ userId: id }),
        this.refreshTokenModel.deleteMany({ userId: id }),
        this.chatSessionModel.deleteMany({ userId: id }),
      ]);
    } catch (error: any) {
      throw new Error(`Lỗi khi xóa người dùng: ${error.message}`);
    }
  }
}
