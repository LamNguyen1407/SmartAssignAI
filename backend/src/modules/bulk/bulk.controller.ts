import {
  Body,
  Controller,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { apiError } from 'src/common/api-error';
import { AssignmentManageGuard } from '../assignment/assignment-access';
import { AuthJwtGuard } from '../guards/jwt.guard';
import { BulkUploadService } from './bulk-upload.service';
import { BulkZipError } from './bulk-zip';

// Tải bài nộp của cả lớp bằng một file zip (H4 của hợp đồng M5).
@Controller('assignments/:id/submissions/bulk')
export class BulkController {
  constructor(private readonly bulk: BulkUploadService) {}

  @UseGuards(AuthJwtGuard, AssignmentManageGuard)
  @UseInterceptors(FileInterceptor('file'))
  @Post()
  async upload(
    @Req() req,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body('llmReviewAllowed') llmReviewAllowed: unknown,
  ) {
    if (!file) {
      throw apiError('missing_files', 'Thiếu file zip (field "file")');
    }
    try {
      return await this.bulk.upload(
        req.user,
        req.assignment,
        file.buffer,
        llmReviewAllowed === 'true',
        req.requestId,
      );
    } catch (error) {
      if (error instanceof BulkZipError) {
        throw apiError(error.code, error.message);
      }
      throw error;
    }
  }
}
