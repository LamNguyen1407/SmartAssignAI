import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { AuthJwtGuard } from '../guards/jwt.guard';
import { SelfCheckQuotaService } from './self-check-quota.service';

@Controller('self-check')
export class SelfCheckController {
  constructor(private readonly quota: SelfCheckQuotaService) {}

  @UseGuards(AuthJwtGuard)
  @Get('quota')
  getQuota(@Req() req) {
    return this.quota.status(req.user);
  }
}
