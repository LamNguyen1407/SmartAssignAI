import { ArgumentsHost, BadRequestException, Catch } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { MulterError } from 'multer';

// Nest 10 đổi lỗi của multer thành 400/413 theo nguyên văn thông báo, nên lỗi mà multer mới thêm
// hoặc đổi chữ sẽ thành 500.
@Catch(MulterError)
export class MulterErrorFilter extends BaseExceptionFilter {
  catch(error: MulterError, host: ArgumentsHost) {
    super.catch(new BadRequestException(error.message), host);
  }
}
