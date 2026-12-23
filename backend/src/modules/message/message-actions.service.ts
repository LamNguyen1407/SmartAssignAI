import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isObjectIdOrHexString } from 'mongoose';
import { apiError } from 'src/common/api-error';
import { FeedbackDto } from 'src/model/dtos/message/feedback.dto';
import {
  ChatSession,
  ChatSessionDocument,
} from 'src/model/schemas/chatSession.schema';
import {
  FeedbackRating,
  Message,
  MessageDocument,
} from 'src/model/schemas/message.schema';
import {
  AiClientService,
  AiServiceRejectedError,
  AiServiceUnavailableError,
} from '../ai/ai-client.service';

// Chỉ câu trả lời v2 có `status`; tin cũ không có traceId, citations (C1).
const isAnswer = (message: Message) =>
  message.type === 'assistant' && !!message.status;

// Việc của chủ phiên trên một tin nhắn.
@Injectable()
export class MessageActionsService {
  private readonly logger = new Logger(MessageActionsService.name);

  constructor(
    @InjectModel(Message.name)
    private readonly messageModel: Model<MessageDocument>,
    @InjectModel(ChatSession.name)
    private readonly sessionModel: Model<ChatSessionDocument>,
    private readonly ai: AiClientService,
  ) {}

  // Tin của phiên người khác cũng là 404: người lạ không biết tin có tồn tại.
  async loadOwnedMessage(
    userId: string,
    messageId: string,
  ): Promise<{ message: MessageDocument; session: ChatSessionDocument }> {
    const message = isObjectIdOrHexString(messageId)
      ? await this.messageModel.findById(messageId).exec()
      : null;
    const session = message
      ? await this.sessionModel
          .findOne({ _id: message.sessionId, userId })
          .exec()
      : null;
    if (!session) {
      throw apiError('message_not_found', 'Không tìm thấy tin nhắn');
    }
    return { message, session };
  }

  async rate(
    userId: string,
    messageId: string,
    dto: FeedbackDto,
    requestId: string,
  ): Promise<{
    messageId: string;
    feedback: {
      rating: FeedbackRating;
      reason: string | null;
      updatedAt: string;
    };
  }> {
    const { message } = await this.loadOwnedMessage(userId, messageId);
    if (!isAnswer(message)) {
      throw apiError(
        'message_not_rateable',
        'Chỉ đánh dấu được câu trả lời của trợ lý',
      );
    }
    const updatedAt = new Date();
    const feedback = { rating: dto.rating, reason: dto.reason ?? null };
    await this.messageModel
      .updateOne(
        { _id: message._id },
        { $set: { feedback: { ...feedback, updatedAt } } },
      )
      .exec();
    if (message.traceId) {
      await this.sendScore(message, dto.rating, requestId);
    }
    return {
      messageId: String(message._id),
      feedback: { ...feedback, updatedAt: updatedAt.toISOString() },
    };
  }

  // Mongo là nguồn sự thật: mất điểm ở trace không làm hỏng lần đánh dấu. Lý do không
  // rời MongoDB (K19).
  private async sendScore(
    message: MessageDocument,
    rating: FeedbackRating,
    requestId: string,
  ): Promise<void> {
    try {
      await this.ai.sendFeedback(
        { traceId: message.traceId, rating },
        requestId,
      );
    } catch (error) {
      let code: string;
      if (error instanceof AiServiceRejectedError) code = error.code;
      else if (error instanceof AiServiceUnavailableError) code = error.reason;
      else throw error;
      this.logger.warn(
        `feedback_score_failed code=${code} status=${error.status ?? '-'} requestId=${requestId} messageId=${String(message._id)}`,
      );
    }
  }
}
