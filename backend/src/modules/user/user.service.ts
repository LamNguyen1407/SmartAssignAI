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
  async editUser(userEditDto: EditUserDto) {
    const { id, name, gender, phoneNumber, dateOfBirth, role } = userEditDto;
    return await this.userModel.findByIdAndUpdate(
      id,
      { name, gender, phoneNumber, dateOfBirth, role },
      { new: true, projection: { password: 0 } },
    );
  }

  async deleteUser({ id }: DeleteUserDto) {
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
