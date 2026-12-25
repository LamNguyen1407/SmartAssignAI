import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isObjectIdOrHexString } from 'mongoose';
import { apiError } from 'src/common/api-error';
import { isDuplicateKeyError } from 'src/common/mongo-errors';
import { AI_SERVICE_CONFIG, AiServiceConfig } from 'src/config/ai-service';
import { FeedbackDto } from 'src/model/dtos/message/feedback.dto';
import {
  ChatSession,
  ChatSessionDocument,
} from 'src/model/schemas/chatSession.schema';
import {
  Escalation,
  EscalationDocument,
} from 'src/model/schemas/escalation.schema';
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
import { toUserRef } from '../chat/user-ref';
import {
  deriveEscalationReason,
  EscalationStudentView,
  toStudentView,
} from '../escalation/escalation-views';

// Chỉ câu trả lời v2 có `status`; tin cũ không có traceId, citations (C1).
const isAnswer = (message: Message) =>
  message.type === 'assistant' && !!message.status;

const messageNotFound = () =>
  apiError('message_not_found', 'Không tìm thấy tin nhắn');

// Việc của chủ phiên trên một tin nhắn.
@Injectable()
export class MessageActionsService {
  private readonly logger = new Logger(MessageActionsService.name);

  constructor(
    @InjectModel(Message.name)
    private readonly messageModel: Model<MessageDocument>,
    @InjectModel(ChatSession.name)
    private readonly sessionModel: Model<ChatSessionDocument>,
    @InjectModel(Escalation.name)
    private readonly escalationModel: Model<EscalationDocument>,
    private readonly ai: AiClientService,
    @Inject(AI_SERVICE_CONFIG) private readonly config: AiServiceConfig,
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
    if (!session) throw messageNotFound();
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

  // Mỗi tin một câu chuyển: bấm lại hay hai tab cùng lúc đều nhận bản đã có (C3).
  async escalate(
    userId: string,
    messageId: string,
  ): Promise<{ view: EscalationStudentView; created: boolean }> {
    const { message, session } = await this.loadOwnedMessage(userId, messageId);
    const question = isAnswer(message)
      ? await this.questionBefore(message)
      : null;
    if (!question || !session.assignmentId) {
      throw apiError(
        'message_not_escalatable',
        'Chỉ chuyển được câu trả lời của trợ lý cho giảng viên',
      );
    }
    const find = () =>
      this.escalationModel.findOne({ messageId: message._id }).exec();
    const existing = await find();
    if (existing) return { view: toStudentView(existing), created: false };
    let escalation: EscalationDocument;
    try {
      escalation = await this.escalationModel.create({
        assignmentId: session.assignmentId,
        messageId: message._id,
        sessionId: message.sessionId,
        askerRef: toUserRef(userId, this.config.userRefSecret),
        question: question.content,
        botAnswer: message.content,
        botStatus: message.status,
        reason: deriveEscalationReason(message.status),
        status: 'open',
      });
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      return { view: toStudentView(await find()), created: false };
    }
    // Phiên (hoặc cả tài khoản) bị xoá trong lúc ghi: không để lại câu chuyển mồ côi.
    if (!(await this.sessionModel.exists({ _id: message.sessionId }).exec())) {
      await this.escalationModel.deleteMany({ _id: escalation._id }).exec();
      throw messageNotFound();
    }
    return { view: toStudentView(escalation), created: true };
  }

  async listForSession(
    userId: string,
    sessionId: string,
  ): Promise<EscalationStudentView[]> {
    const owned = isObjectIdOrHexString(sessionId)
      ? await this.sessionModel.exists({ _id: sessionId, userId }).exec()
      : null;
    if (!owned) throw new NotFoundException('Chat session not found');
    const escalations = await this.escalationModel.find({ sessionId }).exec();
    return escalations.map(toStudentView);
  }

  // Tin của sinh viên được ghi ngay trước câu trả lời nên `_id` nhỏ hơn (C2).
  private async questionBefore(
    answer: MessageDocument,
  ): Promise<MessageDocument | undefined> {
    const [question] = await this.messageModel
      .find({
        sessionId: answer.sessionId,
        type: 'user',
        _id: { $lt: answer._id },
      })
      .sort({ _id: -1 })
      .limit(1)
      .exec();
    return question;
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
