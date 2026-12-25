import { ChatService } from './chat.service';
import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Delete,
  Req,
  Res,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { AuthJwtGuard } from '../guards/jwt.guard';
import { Role } from 'src/model/schemas/user.schema';
import { Response } from 'express';
import { RequestWithId } from 'src/common/request-id.middleware';
import { AskQuestionDto } from 'src/model/dtos/chat/askQuestion.dto';
import { ChatIpThrottlerGuard } from './chat-ip-throttler.guard';
import { ChatUserThrottlerGuard } from './chat-user-throttler.guard';
import { ChatStreamService } from './chat-stream.service';
import { expressSseSink } from './sse-sink';
import { CreateSessionDto } from 'src/model/dtos/chat/createSession.dto';

@Controller('chat')
export class ChatController {
  constructor(
    private readonly chatService: ChatService,
    private readonly chatStream: ChatStreamService,
  ) {}

  @UseGuards(AuthJwtGuard)
  @Post('sessions')
  async createSession(@Body() dto: CreateSessionDto, @Req() req) {
    const chatSession = await this.chatService.createAssignmentSession(
      req.user,
      dto.assignmentId,
    );
    return {
      message: 'Chat session created successfully',
      data: chatSession,
    };
  }

  // Lỗi trước stream ném HttpException nên Nest trả JSON; sau đó sink giữ response.
  // `transform: true` để dto.question là chuỗi đã trim (ValidationPipe toàn cục không transform).
  // Giới hạn IP đứng trước xác thực (K13), giới hạn theo người đứng sau; chỉ route này bị giới hạn.
  @UseGuards(ChatIpThrottlerGuard, AuthJwtGuard, ChatUserThrottlerGuard)
  @Post('sessions/:id/messages/stream')
  async streamAnswer(
    @Param('id') id: string,
    @Body(new ValidationPipe({ transform: true })) dto: AskQuestionDto,
    @Req() req: RequestWithId & { user: { userId: string; role: Role } },
    @Res() res: Response,
  ) {
    await this.chatStream.ask(
      req.user,
      id,
      dto.question,
      req.requestId,
      expressSseSink(res),
    );
  }

  @UseGuards(AuthJwtGuard)
  @Get('get-chat-sessions')
  async getChatSession(@Req() req) {
    if (!req.user.userId) throw new Error('User not found');
    const chatSession = await this.chatService.getChatSession(req.user.userId);
    return {
      message: 'Chat session get successfully',
      data: chatSession,
    };
  }

  @UseGuards(AuthJwtGuard)
  @Get('get-session-by-id/:chatSessionID')
  async getChatSessionByID(
    @Param('chatSessionID') chatSessionID: string,
    @Req() req,
  ) {
    await this.chatService.checkChatSessionOwner(
      chatSessionID,
      req.user.userId,
    );
    const chatSession =
      await this.chatService.getChatSessionByID(chatSessionID);
    return {
      message: 'Chat session get successfully',
      data: chatSession,
    };
  }

  @UseGuards(AuthJwtGuard)
  @Get('get-messages/:chatSessionID')
  async getMessages(@Param('chatSessionID') chatSessionID: string, @Req() req) {
    await this.chatService.checkChatSessionOwner(
      chatSessionID,
      req.user.userId,
    );
    const messages = await this.chatService.getMessagesBySession(chatSessionID);
    return {
      message: 'Messages get successfully',
      data: messages,
    };
  }

  @UseGuards(AuthJwtGuard)
  @Delete('/deleteChatSession')
  async deleteChatSession(@Body() body: { chatSessionID: string }, @Req() req) {
    await this.chatService.checkChatSessionOwner(
      body.chatSessionID,
      req.user.userId,
    );
    const deletedSession = await this.chatService.deleteChatSession(
      body.chatSessionID,
    );
    if (!deletedSession) {
      return {
        message: 'ChatSession not found',
      };
    }
    return {
      message: 'ChatSession deleted successfully',
    };
  }
}
