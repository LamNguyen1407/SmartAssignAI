import { OmitType, PartialType } from '@nestjs/mapped-types';
import {
  IsDateString,
  IsEmail,
  IsEnum,
  IsMongoId,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  ValidateIf,
} from 'class-validator';
import { Gender, Role } from 'src/model/schemas/user.schema';

// Form của admin không giới hạn độ dài hay độ mạnh mật khẩu, nên ở đây cũng không.
export class CreateUserDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  // `@` để dành cho email: đăng nhập phân biệt hai loại theo ký tự này.
  @IsString()
  @Matches(/^\s*[^@\s][^@]*$/, {
    message: 'username must not be empty or contain @',
  })
  username: string;

  @IsEmail()
  email: string;

  @IsString()
  @IsNotEmpty()
  password: string;

  @IsEnum(Gender)
  gender: Gender;

  @IsOptional()
  @IsString()
  phoneNumber?: string | null;

  @IsOptional()
  @IsDateString()
  dateOfBirth?: Date | null;

  // ValidateIf thay IsOptional: IsOptional cho qua cả null.
  @ValidateIf((o) => o.role !== undefined)
  @IsEnum(Role)
  role?: Role;
}

export class DeleteUserDto {
  @IsMongoId()
  id: string;
}

// Form không có mật khẩu và không đổi được email, tên đăng nhập.
export class EditUserDto extends PartialType(
  OmitType(CreateUserDto, ['username', 'email', 'password']),
  { skipNullProperties: false },
) {
  @IsMongoId()
  id: string;
}
