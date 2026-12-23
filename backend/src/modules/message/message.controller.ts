import {
  Body,
  Controller,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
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
}
