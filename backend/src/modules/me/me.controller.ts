import {
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthJwtGuard } from '../guards/jwt.guard';
import { ConsentService, LLM_CONSENT_VERSION } from './consent.service';

@Controller('me')
@UseGuards(AuthJwtGuard)
export class MeController {
  constructor(private readonly consent: ConsentService) {}

  @Get('llm-consent')
  status(@Req() req) {
    return this.consent.status(req.user.userId);
  }

  // `@HttpCode(200)`: Nest mặc định trả 201 cho @Post.
  @Post('llm-consent')
  @HttpCode(200)
  async give(@Req() req) {
    const consentedAt = await this.consent.give(req.user.userId);
    return { consentedAt, version: LLM_CONSENT_VERSION };
  }
}
