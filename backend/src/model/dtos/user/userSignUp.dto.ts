import { Gender } from 'src/model/schemas/user.schema';
import {
  IsString,
  IsEmail,
  IsOptional,
  IsEnum,
  MinLength,
  MaxLength,
  IsNotEmpty,
  Matches,
  IsDateString,
  ValidateBy,
} from 'class-validator';

// Cùng luật với form đăng ký (`frontend/src/interface/registerForm.interface.ts`).
export class UserSignUpDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(50)
  name: string;

  @IsString()
  @MinLength(4)
  @IsNotEmpty()
  @MaxLength(20)
  @Matches(/^[a-zA-Z0-9_]+$/, {
    message: 'username can only contain letters, numbers, and underscores',
  })
  username: string;

  @IsString()
  @IsNotEmpty()
  @MinLength(8, { message: 'Password must be at least 8 characters long' })
  @MaxLength(20, { message: 'Password must be at most 20 characters long' })
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*(),.?":{}|<>]).+$/, {
    message:
      'Password must include at least 1 lowercase letter, 1 uppercase letter, 1 number, and 1 special character',
  })
  password: string;

  @IsEmail()
  @IsNotEmpty()
  email: string;

  @IsOptional()
  // Form gửi chuỗi rỗng khi bỏ trống.
  @Matches(/^(\+?\d{7,15})?$/, {
    message: 'phoneNumber must be 7-15 digits, may start with +',
  })
  phoneNumber?: string;

  @IsOptional()
  @Matches(/^\S+:\/\/.+/, { message: 'avatarUrl must be a URL' })
  avatarUrl?: string;

  @IsOptional()
  @IsDateString()
  @ValidateBy(
    {
      name: 'notInFuture',
      validator: { validate: (value) => new Date(value) <= new Date() },
    },
    { message: 'dateOfBirth cannot be in the future' },
  )
  dateOfBirth?: Date;

  @IsEnum(Gender)
  @IsNotEmpty()
  gender: Gender;
}
