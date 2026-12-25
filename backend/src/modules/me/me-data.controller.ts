import {
  Controller,
  Delete,
  HttpCode,
  HttpException,
  HttpStatus,
  Logger,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { RequestWithId } from 'src/common/request-id.middleware';
import { Role } from 'src/model/schemas/user.schema';
import { AuthJwtGuard } from '../guards/jwt.guard';
import { AiErasureService } from './ai-erasure.service';
import {
  DeletedCounts,
  roleNotSupported,
  UserDataService,
} from './user-data.service';

// Như `AuthController.logout`.
function clearAuthCookies(response: Response): void {
  response.clearCookie('accessToken');
  response.clearCookie('refreshToken');
}

@Controller('me')
@UseGuards(AuthJwtGuard)
export class MeDataController {
  private readonly logger = new Logger(MeDataController.name);

  constructor(
    private readonly userData: UserDataService,
    private readonly erasure: AiErasureService,
  ) {}

  @Delete('data')
  @HttpCode(200)
  async erase(
    @Req() req: RequestWithId & { user: { userId: string; role: Role } },
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ deleted: DeletedCounts; gradingJobs: 'erased' | 'pending' }> {
    if (req.user.role !== Role.USER) throw roleNotSupported();
    const { deleted, submissionIds, retried } = await this.userData
      .erase(req.user.userId)
      .catch((error) => {
        // Tài khoản đã mất ở lần gọi trước: cookie còn lại chỉ dẫn tới lỗi.
        if (
          error instanceof HttpException &&
          error.getStatus() === HttpStatus.UNAUTHORIZED
        ) {
          clearAuthCookies(response);
        }
        throw error;
      });
    const gradingJobs = await this.eraseGradingJobs(
      submissionIds,
      retried,
      req.requestId,
    );
    clearAuthCookies(response);
    // Không ghi id người: chỉ số đếm.
    this.logger.log(
      `me_data xoá xong requestId=${req.requestId} gradingJobs=${gradingJobs} ${JSON.stringify(deleted)}`,
    );
    return { deleted, gradingJobs };
  }

  // Tài khoản đã mất nên lỗi ở đây không được thành 500: dấu còn đó, lượt sau thử lại.
  // Chỉ dọn dấu của chính người gọi: dấu của người khác do lịch lo, sinh viên không phải chờ.
  private async eraseGradingJobs(
    submissionIds: string[],
    retried: boolean,
    requestId: string,
  ): Promise<'erased' | 'pending'> {
    try {
      const { left } = await this.erasure.drain(requestId, submissionIds);
      if (left > 0) return 'pending';
      // Không biết hết bài của lần trước, nên còn dấu nào cũng có thể là của người này.
      return retried && (await this.erasure.hasMarks()) ? 'pending' : 'erased';
    } catch (error) {
      this.logger.error(
        `ai_erasure lỗi requestId=${requestId} ${(error as Error).name}`,
      );
      return 'pending';
    }
  }
}
