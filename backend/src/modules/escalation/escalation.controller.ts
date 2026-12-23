import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { Roles } from 'src/common/decorators/roles.decorator';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { RequestWithId } from 'src/common/request-id.middleware';
import { AnswerEscalationDto } from 'src/model/dtos/escalation/answerEscalation.dto';
import { CloseEscalationDto } from 'src/model/dtos/escalation/closeEscalation.dto';
import { LinkEscalationDto } from 'src/model/dtos/escalation/linkEscalation.dto';
import { ListEscalationsDto } from 'src/model/dtos/escalation/listEscalations.dto';
import { Role } from 'src/model/schemas/user.schema';
import { AuthJwtGuard } from '../guards/jwt.guard';
import { LlmConsentGuard } from '../me/llm-consent.guard';
import { EscalationService } from './escalation.service';

@Controller('escalations')
@UseGuards(AuthJwtGuard, RolesGuard)
@Roles(Role.LECTURE, Role.ADMIN)
export class EscalationController {
  constructor(private readonly escalations: EscalationService) {}

  @Get()
  list(@Req() req: RequestWithId & { user }, @Query() dto: ListEscalationsDto) {
    return this.escalations.list(req.user, dto, req.requestId);
  }

  // Câu trả lời thành FAQ và đi tới nhà cung cấp embedding (C11).
  @UseGuards(LlmConsentGuard)
  @Post(':id/answer')
  answer(
    @Req() req: RequestWithId & { user },
    @Param('id') id: string,
    @Body(new ValidationPipe({ transform: true })) dto: AnswerEscalationDto,
  ) {
    return this.escalations.answer(req.user, id, dto, req.requestId);
  }

  @HttpCode(200)
  @Post(':id/link')
  link(
    @Req() req: RequestWithId & { user },
    @Param('id') id: string,
    @Body() dto: LinkEscalationDto,
  ) {
    return this.escalations.link(req.user, id, dto, req.requestId);
  }

  @HttpCode(200)
  @Post(':id/close')
  close(
    @Req() req: RequestWithId & { user },
    @Param('id') id: string,
    @Body(new ValidationPipe({ transform: true })) dto: CloseEscalationDto,
  ) {
    return this.escalations.close(req.user, id, dto, req.requestId);
  }
}
