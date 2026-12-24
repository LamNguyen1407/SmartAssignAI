import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { Response } from 'express';
import { RequestWithId } from 'src/common/request-id.middleware';
import { FeedbackDto } from 'src/model/dtos/message/feedback.dto';
import { AuthJwtGuard } from '../guards/jwt.guard';
import { MessageActionsService } from './message-actions.service';

@UseGuards(AuthJwtGuard)
@Controller()
export class MessageController {
  constructor(private readonly actions: MessageActionsService) {}

  @HttpCode(200)
  @Post('messages/:id/feedback')
  rate(
    @Req() req: RequestWithId & { user },
    @Param('id') id: string,
    @Body(new ValidationPipe({ transform: true })) dto: FeedbackDto,
  ) {
    return this.actions.rate(req.user.userId, id, dto, req.requestId);
  }

  @Post('messages/:id/escalate')
  async escalate(
    @Req() req,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { view, created } = await this.actions.escalate(req.user.userId, id);
    res.status(created ? 201 : 200);
    return view;
  }

  @Get('chat/sessions/:id/escalations')
  listEscalations(@Req() req, @Param('id') id: string) {
    return this.actions.listForSession(req.user.userId, id);
  }
}
