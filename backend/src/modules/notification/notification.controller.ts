import {
  Controller,
  DefaultValuePipe,
  Get,
  HttpCode,
  Param,
  ParseBoolPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthJwtGuard } from '../guards/jwt.guard';
import { NotificationService } from './notification.service';

@Controller('notifications')
@UseGuards(AuthJwtGuard)
export class NotificationController {
  constructor(private readonly notifications: NotificationService) {}

  // ParseBoolPipe chỉ nhận `true`/`false`, giá trị khác → 400.
  @Get()
  list(
    @Req() req,
    @Query('unread', new DefaultValuePipe(false), ParseBoolPipe)
    unread: boolean,
  ) {
    return this.notifications.list(req.user.userId, { unread });
  }

  @HttpCode(204)
  @Post(':id/read')
  markRead(@Req() req, @Param('id') id: string) {
    return this.notifications.markRead(req.user.userId, id);
  }
}
