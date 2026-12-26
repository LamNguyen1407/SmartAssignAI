import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { UserLoginDto } from 'src/model/dtos/user/userLogin.dto';
import { UserSignUpDto } from 'src/model/dtos/user/userSignUp.dto';
import { User } from 'src/model/schemas/user.schema';
import * as bcrypt from 'bcrypt';
import { JwtService } from '@nestjs/jwt';
import { v4 as uuidv4 } from 'uuid';
import { nanoid } from 'nanoid';
import { RefreshToken } from 'src/model/schemas/refreshToken.schema';
import { RefreshTokenDto } from 'src/model/dtos/user/refreshToken.dto';
import { ChangePasswordDto } from 'src/model/dtos/user/changePassword.dto';
import { ResetToken } from 'src/model/schemas/resetToken.schema';
import { isDuplicateKeyError } from 'src/common/mongo-errors';
import { EmailService } from '../email/email.service';
import { AccountService, accountGone } from '../me/account.service';
import { ResetPasswordDto } from 'src/model/dtos/user/resetPassword.dto';

// Tài khoản không tồn tại vẫn phải so mật khẩu, để thời gian trả lời không cho biết điều đó.
const DUMMY_HASH = bcrypt.hashSync(nanoid(), 10);

function sessionExpiry(): Date {
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 7); // Set expiration to 7 days from now
  return expiresAt;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @InjectModel(User.name) private readonly userModel: Model<User>,
    @InjectModel(RefreshToken.name)
    private readonly refreshTokenModel: Model<RefreshToken>,
    @InjectModel(ResetToken.name)
    private readonly resetTokenModel: Model<ResetToken>,
    private readonly jwtService: JwtService,
    private readonly emailService: EmailService,
    private readonly accounts: AccountService,
  ) {}

  // async validateUser(userLoginDto: UserLoginDto): Promise<any> {
  //     const {username, password} = userLoginDto;
  //     const user = await this.userModel.findOne({ username });
  //     if (user && user.password === password) {
  //         const { password, ...result } = user;
  //         return result;
  //     }
  //     return null;
  // }

  async signUp(userSignUpDto: UserSignUpDto) {
    //check if email or username exists
    const { username, email, password } = userSignUpDto;
    const existingUser = await this.userModel.findOne({
      $or: [{ username }, { email }],
    });
    if (existingUser) {
      throw new BadRequestException('Username or email already exists');
    }
    //hash password before saving (omitted for brevity)
    const hashPassword = await bcrypt.hash(password, 10);
    // Chỉ nhận field người dùng tự khai; role, isActive, isEmailVerified để schema đặt mặc định.
    const { name, gender, phoneNumber, avatarUrl, dateOfBirth } = userSignUpDto;
    const user = await this.userModel
      .create({
        name,
        username,
        email,
        password: hashPassword,
        gender,
        phoneNumber,
        avatarUrl,
        dateOfBirth,
      })
      .catch((error) => {
        // Hai lần đăng ký cùng lúc. Lỗi của MongoDB chứa email nên không để nó vào log.
        if (!isDuplicateKeyError(error)) throw error;
        throw new BadRequestException('Username or email already exists');
      });
    const { password: _, ...userWithoutPassword } = user.toObject();
    return userWithoutPassword;
  }

  async login(userLoginDto: UserLoginDto) {
    const { identifier, password } = userLoginDto;

    // Có `@` thì chỉ là email: tên đăng nhập trùng email của người khác không được chặn người đó.
    const user = await this.userModel.findOne(
      identifier.includes('@')
        ? { email: identifier }
        : { username: identifier },
    );

    //compare password
    const isPasswordValid = await bcrypt.compare(
      password,
      user?.password ?? DUMMY_HASH,
    );
    if (!user || !isPasswordValid) {
      throw new BadRequestException('Invalid username, email or password');
    }
    const payload = {
      sub: user._id,
      role: user.role,
      name: user.name,
      email: user.email,
    };
    const accessToken = await this.jwtService.signAsync(payload);
    const refreshToken = uuidv4(); // Generate a unique refresh token
    await this.storeRefreshToken(String(user._id), refreshToken);
    // Mật khẩu đổi giữa lúc kiểm và lúc lưu phiên: phiên này không được sống tiếp.
    if (
      !(await this.userModel.exists({ _id: user._id, password: user.password }))
    ) {
      await this.endSessions(String(user._id));
      throw new BadRequestException('Invalid username, email or password');
    }
    const result = { accessToken, refreshToken };
    const { password: _, ...userWithoutPassword } = user.toObject();
    return { ...result, userWithoutPassword };
  }

  async refreshTokens(refreshTokenDto: RefreshTokenDto) {
    const { token } = refreshTokenDto;
    // Token lấy từ cookie, không qua DTO; cookie-parser đổi `j:{"$ne":null}` thành object, và
    // object đó khớp token của người khác.
    if (typeof token !== 'string') {
      throw new BadRequestException('Invalid refresh token');
    }
    const storedToken = await this.refreshTokenModel.findOne({
      token,
      expiresAt: { $gt: new Date() },
    });
    if (!storedToken) {
      throw new BadRequestException('Invalid refresh token');
    }
    const user = await this.userModel.findById(storedToken.userId);
    if (!user) {
      throw new BadRequestException('Invalid refresh token');
    }
    const accessToken = await this.jwtService.signAsync({
      sub: user._id,
      role: user.role,
      name: user.name,
      email: user.email,
    });
    const refreshToken = uuidv4();
    // Không upsert: phiên bị xoá trong lúc này (đổi mật khẩu, đăng xuất) thì không được tạo lại.
    const { matchedCount } = await this.refreshTokenModel.updateOne(
      { _id: storedToken._id },
      { $set: { token: refreshToken, expiresAt: sessionExpiry() } },
    );
    const userId = String(user._id);
    await this.accounts.confirmWrite(userId, () => this.endSessions(userId));
    if (matchedCount === 0) {
      throw new BadRequestException('Invalid refresh token');
    }
    return { accessToken, refreshToken };
  }

  async storeRefreshToken(userId: string, token: string) {
    await this.refreshTokenModel.updateOne(
      { userId },
      { $set: { token, expiresAt: sessionExpiry() } },
      { upsert: true },
    ); // Use upsert option to create a new document if it doesn't exist({token, userId, expiresAt})
    await this.accounts.confirmWrite(userId, () =>
      this.refreshTokenModel.deleteMany({ userId }).exec(),
    );
  }

  async logout(userId: string) {
    await this.endSessions(userId);
  }

  // Xoá hết chứ không xoá một: hai lần đăng nhập đầu tiên chạy song song có thể tạo hai bản ghi.
  private async endSessions(userId: string) {
    await this.refreshTokenModel.deleteMany({ userId }).exec();
  }

  async changePassword(userid: string, changePasswordDto: ChangePasswordDto) {
    const { oldPassword, newPassword } = changePasswordDto;
    const user = await this.userModel.findById(userid);
    if (!user) {
      throw new BadRequestException('User not found');
    }
    const isOldPasswordValid = await bcrypt.compare(oldPassword, user.password);
    if (!isOldPasswordValid) {
      throw new BadRequestException('Old password is incorrect');
    }
    const hashPassword = await bcrypt.hash(newPassword, 10);
    const changed = await this.userModel
      .findByIdAndUpdate(
        userid,
        { password: hashPassword },
        { new: true, projection: { password: 0 } },
      )
      .exec();
    if (!changed) throw accountGone();
    // Đổi mật khẩu thì ai đang giữ refresh token cũ cũng phải đăng nhập lại.
    await this.endSessions(userid);
    return changed;
  }

  // Trả lời trước khi tra cứu: cả nội dung lẫn thời gian đều không cho biết email có tài khoản.
  forgotPassword(email: string) {
    void this.sendResetMail(email);
    return {
      message:
        'If this email is registered, a password reset link has been sent to it',
    };
  }

  // Chạy sau câu trả lời nên không bao giờ ném lỗi.
  private async sendResetMail(email: string): Promise<void> {
    try {
      const user = await this.userModel.findOne({ email });
      if (!user) return;
      const resetToken = nanoid(64);
      const expiresAt = new Date();
      expiresAt.setHours(expiresAt.getHours() + 1); // Set expiration to 1 hour from now
      await this.resetTokenModel.updateOne(
        { userId: user._id },
        { $set: { token: resetToken, expiresAt } },
        { upsert: true },
      );
      await this.accounts.confirmWrite(String(user._id), () =>
        this.resetTokenModel.deleteMany({ userId: user._id }).exec(),
      );

      const resetLink = `${process.env.FRONTEND_URL}/reset-password?token=${resetToken}`;
      await this.emailService.sendMail(
        email,
        'Password Reset Request',
        `
            <h2>Reset Your Password</h2>
            <p>We received a request to reset your password.</p>
            <p>Click below to reset it:</p>

            <a href="${resetLink}" style="
                display:inline-block;
                padding:10px 20px;
                background:#4f46e5;
                color:white;
                border-radius:6px;
                text-decoration:none;
            ">Reset Password</a>

            <p>This link will expire in <b>1 hour</b>.</p>
            <p>If you did not request this, ignore this email.</p>
            `,
      );
    } catch (error) {
      // Lỗi của nodemailer chứa địa chỉ người nhận nên chỉ log mã hoặc tên lỗi.
      this.logger.error(
        `reset_mail_failed code=${error?.code ?? error?.name ?? 'unknown'}`,
      );
    }
  }

  async resetPassword(resetPassword: ResetPasswordDto) {
    const { token, password } = resetPassword;
    const resetToken = await this.resetTokenModel.findOneAndDelete({
      token,
      expiresAt: { $gte: new Date() },
    });
    if (!resetToken) {
      throw new BadRequestException('Invalid or expired reset token');
    }
    const hashPassword = await bcrypt.hash(password, 10);
    const { matchedCount } = await this.userModel
      .updateOne({ _id: resetToken.userId }, { password: hashPassword })
      .exec();
    if (matchedCount === 0) {
      throw new BadRequestException('User not found');
    }
    // Hai yêu cầu gần nhau có thể đã gửi hai link; dùng một link thì link kia hết hiệu lực.
    await this.resetTokenModel.deleteMany({ userId: resetToken.userId }).exec();
    await this.endSessions(resetToken.userId);
    return { message: 'Password has been reset successfully' };
  }
}
