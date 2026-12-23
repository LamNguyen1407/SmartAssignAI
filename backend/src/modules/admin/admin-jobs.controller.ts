import { Controller, Get, Logger, Req, UseGuards } from '@nestjs/common';
import { apiError } from 'src/common/api-error';
import { Roles } from 'src/common/decorators/roles.decorator';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { RequestWithId } from 'src/common/request-id.middleware';
import { Role } from 'src/model/schemas/user.schema';
import { AiClientService } from '../ai/ai-client.service';
import { JobStatsView } from '../ai/ai-contract';
import { logAiError } from '../ai/log-ai-error';
import { AuthJwtGuard } from '../guards/jwt.guard';

@Controller('admin/jobs')
export class AdminJobsController {
  private readonly logger = new Logger(AdminJobsController.name);

  constructor(private readonly ai: AiClientService) {}

  // Số job theo loại và trạng thái, chuyển nguyên từ ai-api (C1).
  @UseGuards(AuthJwtGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @Get('stats')
  async stats(@Req() req: RequestWithId): Promise<JobStatsView> {
    try {
      return await this.ai.jobStats(req.requestId);
    } catch (error) {
      logAiError(this.logger, error, `requestId=${req.requestId} job-stats`);
      throw apiError(
        'ai_unavailable',
        'Dịch vụ AI tạm thời không dùng được, thử lại sau',
      );
    }
  }
}
