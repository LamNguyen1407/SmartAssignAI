import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isObjectIdOrHexString } from 'mongoose';
import { apiError } from 'src/common/api-error';
import { AI_SERVICE_CONFIG, AiServiceConfig } from 'src/config/ai-service';
import {
  Assignment,
  AssignmentDocument,
} from 'src/model/schemas/assignment.schema';
import {
  ChatSession,
  ChatSessionDocument,
} from 'src/model/schemas/chatSession.schema';
import { Message, MessageDocument } from 'src/model/schemas/message.schema';
import {
  AiClientService,
  AiServiceRejectedError,
  AiServiceUnavailableError,
  AnswerStream,
} from '../ai/ai-client.service';
import { AnswerRequest, FinalPayload, MemoryPayload } from '../ai/ai-contract';
import { AuthUser } from '../assignment/assignment-access';
import { ConsentService } from '../me/consent.service';
import { ChatQuotaService, QuotaTicket } from './chat-quota.service';
import { NEW_SESSION_TITLE } from './chat.service';
import { SseSink } from './sse-sink';
import { toUserRef } from './user-ref';

type Outcome = 'final' | 'error' | 'aborted';
type FinishResult = 'sent' | 'store_failed' | 'session_deleted';

// Proxy một câu hỏi: kiểm quyền và chính sách, gom lịch sử, gọi ai-api, chuyển tiếp
// sự kiện cho trình duyệt ngay khi nhận, lưu tin nhắn sau `final` (F2-F13).
@Injectable()
export class ChatStreamService {
  private readonly logger = new Logger(ChatStreamService.name);
  // Phiên đang có câu trả lời chạy (F13); một tiến trình NestJS là đủ cho M1.
  private readonly busy = new Set<string>();

  constructor(
    @InjectModel(ChatSession.name)
    private readonly sessionModel: Model<ChatSessionDocument>,
    @InjectModel(Message.name)
    private readonly messageModel: Model<MessageDocument>,
    @InjectModel(Assignment.name)
    private readonly assignmentModel: Model<AssignmentDocument>,
    private readonly consent: ConsentService,
    private readonly quota: ChatQuotaService,
    private readonly ai: AiClientService,
    @Inject(AI_SERVICE_CONFIG) private readonly config: AiServiceConfig,
  ) {}

  // Ném HttpException (F2) trước `sink.open()`; sau đó không ném nữa, lỗi thành sự kiện `error`.
  async ask(
    user: AuthUser,
    sessionId: string,
    question: string,
    requestId: string,
    sink: SseSink,
  ): Promise<void> {
    const session = isObjectIdOrHexString(sessionId)
      ? await this.sessionModel
          .findOne({ _id: sessionId, userId: user.userId })
          .exec()
      : null;
    if (!session) throw new NotFoundException('Chat session not found');
    if (!session.assignmentId) {
      throw apiError(
        'session_read_only',
        'Phiên cũ chỉ để xem, hãy tạo phiên mới cho bài tập lớn',
      );
    }
    const assignment = await this.assignmentModel
      .findById(session.assignmentId)
      .exec();
    if (
      !assignment ||
      assignment.status !== 'open' ||
      !assignment.currentSpecId
    ) {
      throw apiError(
        'assignment_unavailable',
        'Bài tập lớn chưa mở hoặc chưa có đề hiện hành',
      );
    }

    if (!(await this.consent.hasConsented(user.userId))) {
      throw apiError(
        'llm_consent_required',
        'Cần đồng ý gửi dữ liệu cho nhà cung cấp LLM trước khi hỏi',
      );
    }

    // Khoá theo id chuẩn của document: id hex viết hoa cũng cast về cùng ObjectId.
    const lockKey = String(session._id);
    if (this.busy.has(lockKey)) {
      throw apiError(
        'session_busy',
        'Phiên đang trả lời một câu hỏi khác, hãy đợi xong',
      );
    }
    this.busy.add(lockKey);
    let ticket: QuotaTicket | null = null;
    let refundDue = false;
    try {
      const startedAt = Date.now();
      ticket = await this.quota.consume(user);
      let history: Awaited<ReturnType<typeof this.loadHistory>>;
      let stream: AnswerStream;
      try {
        history = await this.loadHistory(session);
        const body: AnswerRequest = {
          requestId,
          assignmentId: String(assignment._id),
          specDocumentId: String(assignment.currentSpecId),
          question,
          history,
          historySummary: session.summaryContext ?? '',
          userRef: toUserRef(user.userId, this.config.userRefSecret),
          policy: {
            protectedIdentifiers: assignment.protectedIdentifiers,
            maxCodeLines: this.config.chatMaxCodeLines,
          },
          modeOverride: null,
        };
        stream = await this.openUpstream(body, requestId, sessionId);
      } catch (error) {
        refundDue = true;
        throw error;
      }
      refundDue = await this.relay(stream, sink, {
        sessionId,
        requestId,
        question,
        session,
        history,
        startedAt,
        ticket,
      });
    } finally {
      this.busy.delete(lockKey);
      // Không chờ: MongoDB chậm không được giữ response hay khoá phiên.
      if (refundDue) void this.refund(ticket, requestId);
    }
  }

  // `ChatQuotaService.refund` tự log lỗi, không ném.
  private async refund(ticket: QuotaTicket | null, requestId: string) {
    if (await this.quota.refund(ticket, requestId)) {
      this.logger.log(`quota_refunded requestId=${requestId}`);
    }
  }

  // Tin `user`/`assistant` có nội dung của phiên, sau mốc đã tóm tắt, 40 tin gần nhất, cũ trước (F7).
  private async loadHistory(session: ChatSessionDocument) {
    const filter: Record<string, unknown> = {
      sessionId: session._id,
      type: { $in: ['user', 'assistant'] },
      content: { $ne: '' },
    };
    if (session.summarizedUntil) {
      filter._id = { $gt: session.summarizedUntil };
    }
    const latest = await this.messageModel
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(this.config.chatHistoryMaxMessages)
      .exec();
    return latest.reverse().map((m) => ({
      id: String(m._id),
      role: m.type as 'user' | 'assistant',
      content: m.content,
    }));
  }

  private async openUpstream(
    body: AnswerRequest,
    requestId: string,
    sessionId: string,
  ): Promise<AnswerStream> {
    try {
      return await this.ai.streamAnswer(body, requestId);
    } catch (error) {
      if (
        error instanceof AiServiceRejectedError ||
        error instanceof AiServiceUnavailableError
      ) {
        this.logger.warn(
          `ai-api không mở được stream requestId=${requestId} sessionId=${sessionId} ${error.name} status=${(error as { status?: number }).status ?? '-'} code=${(error as { code?: string }).code ?? (error as { reason?: string }).reason ?? '-'}`,
        );
        throw error instanceof AiServiceRejectedError
          ? apiError('upstream_rejected', 'ai-api từ chối yêu cầu')
          : apiError('upstream_unavailable', 'ai-api tạm thời không dùng được');
      }
      throw error;
    }
  }

  // Trả true khi phải trả lượt hỏi (K13).
  private async relay(
    stream: AnswerStream,
    sink: SseSink,
    ctx: {
      sessionId: string;
      requestId: string;
      question: string;
      session: ChatSessionDocument;
      history: { id: string }[];
      startedAt: number;
      ticket: QuotaTicket | null;
    },
  ): Promise<boolean> {
    const { sessionId, requestId } = ctx;
    let aborted = false;
    let finalSeen = false;
    let outcome: Outcome | undefined;
    let status: string | undefined;
    let firstDeltaMs: number | undefined;
    let sessionDeleted = false;
    const abort = () => {
      if (finalSeen || aborted) return;
      aborted = true;
      stream.abort();
    };

    sink.open();
    sink.onClose(abort);
    if (sink.closed) abort();

    const fail = (code: string, message: string) => {
      outcome = 'error';
      sink.send('error', { code, message, retryable: true });
    };

    try {
      for await (const event of stream) {
        if (aborted) break;
        if (finalSeen) {
          if (event.event === 'memory') {
            await this.storeMemory(event.data, ctx);
          }
          continue;
        }
        if (event.event === 'step' || event.event === 'delta') {
          if (event.event === 'delta') {
            firstDeltaMs ??= Date.now() - ctx.startedAt;
          }
          sink.send(event.event, event.data);
        } else if (event.event === 'error') {
          outcome = 'error';
          sink.send('error', event.data);
          break;
        } else if (event.event === 'final') {
          const result = await this.finish(event.data, sink, ctx);
          if (result !== 'sent') {
            outcome = 'error';
            sessionDeleted = result === 'session_deleted';
            break;
          }
          finalSeen = true;
          outcome = 'final';
          status = event.data.status;
        }
      }
      if (!outcome && !aborted) {
        fail(
          'upstream_incomplete',
          'ai-api đóng kết nối khi chưa trả lời xong',
        );
      }
    } catch (error) {
      if (!aborted && !outcome) {
        const idle =
          error instanceof AiServiceUnavailableError &&
          error.axiosCode === 'idle_timeout';
        fail(
          idle ? 'upstream_timeout' : 'upstream_incomplete',
          idle
            ? 'ai-api im lặng quá lâu'
            : 'ai-api ngắt kết nối khi chưa trả lời xong',
        );
      } else if (!aborted) {
        this.logger.error(
          `relay lỗi sau kết quả requestId=${requestId} sessionId=${sessionId} ${(error as Error).name}`,
        );
      }
    } finally {
      stream.abort();
      sink.end();
    }

    // Trả lượt khi lỗi thuộc về hệ thống. Phiên bị xoá thì không trả: sinh viên đã đọc
    // các `delta`, trả lượt là cho hỏi không giới hạn.
    const refundDue =
      ctx.ticket !== null && outcome === 'error' && !aborted && !sessionDeleted;
    const quota = !ctx.ticket
      ? 'exempt'
      : refundDue
        ? 'refund_due'
        : 'consumed';
    this.logger.log(
      `ask requestId=${requestId} sessionId=${sessionId} outcome=${aborted ? 'aborted' : (outcome ?? 'error')} quota=${quota} status=${status ?? '-'} firstDeltaMs=${firstDeltaMs ?? '-'} totalMs=${Date.now() - ctx.startedAt}`,
    );
    return refundDue;
  }

  // Lưu hai tin rồi mới gửi `final` (F4, F5). Khác 'sent' nghĩa là đã gửi `error` thay cho `final`.
  private async finish(
    final: FinalPayload,
    sink: SseSink,
    ctx: {
      sessionId: string;
      requestId: string;
      question: string;
      session: ChatSessionDocument;
    },
  ): Promise<FinishResult> {
    let userMessageId: string;
    let messageId: string;
    try {
      const [userMessage, assistantMessage] =
        await this.messageModel.insertMany([
          { sessionId: ctx.sessionId, type: 'user', content: ctx.question },
          {
            sessionId: ctx.sessionId,
            type: 'assistant',
            content: final.answer,
            status: final.status,
            citations: final.citations,
            mode: final.mode,
            traceId: final.traceId,
            usage: final.usage,
            checks: final.checks,
          },
        ]);
      userMessageId = String(userMessage._id);
      messageId = String(assistantMessage._id);
      // Xoá phiên không chờ khoá `busy`: kiểm lại sau khi ghi, phiên đã xoá thì xoá luôn tin vừa ghi.
      if (!(await this.sessionModel.exists({ _id: ctx.session._id }).exec())) {
        await this.messageModel.deleteMany({ sessionId: ctx.sessionId }).exec();
        this.logger.warn(
          `phiên bị xoá trong lúc trả lời, bỏ câu trả lời requestId=${ctx.requestId} sessionId=${ctx.sessionId}`,
        );
        sink.send('error', {
          code: 'internal_error',
          message: 'Phiên đã bị xoá nên câu trả lời không được lưu',
          retryable: true,
        });
        return 'session_deleted';
      }
    } catch (error) {
      this.logger.error(
        `lưu tin nhắn thất bại requestId=${ctx.requestId} sessionId=${ctx.sessionId} ${(error as Error).name}`,
      );
      sink.send('error', {
        code: 'internal_error',
        message: 'Không lưu được câu trả lời, hãy thử lại',
        retryable: true,
      });
      return 'store_failed';
    }
    await this.setTitle(final, ctx);
    sink.send('final', { ...final, messageId, userMessageId });
    return 'sent';
  }

  // Tiêu đề thật chỉ ghi khi còn là tiêu đề tạm (F1); lỗi ở đây không chặn `final`.
  private async setTitle(
    final: FinalPayload,
    ctx: { sessionId: string; requestId: string },
  ) {
    const title =
      typeof final.suggestedTitle === 'string'
        ? final.suggestedTitle.trim()
        : '';
    if (!title) return;
    try {
      await this.sessionModel
        .updateOne(
          { _id: ctx.sessionId, title: NEW_SESSION_TITLE },
          { $set: { title } },
        )
        .exec();
    } catch (error) {
      this.logger.warn(
        `không ghi được tiêu đề requestId=${ctx.requestId} sessionId=${ctx.sessionId} ${(error as Error).name}`,
      );
    }
  }

  // `summarizedUntil` phải là id của một tin đã gửi trong `history` của chính request này (F8).
  private async storeMemory(
    memory: MemoryPayload,
    ctx: {
      sessionId: string;
      requestId: string;
      history: { id: string }[];
    },
  ) {
    if (
      typeof memory.historySummary !== 'string' ||
      !ctx.history.some((h) => h.id === memory.summarizedUntil)
    ) {
      return;
    }
    try {
      await this.sessionModel
        .updateOne(
          { _id: ctx.sessionId },
          {
            $set: {
              summaryContext: memory.historySummary,
              summarizedUntil: memory.summarizedUntil,
            },
          },
        )
        .exec();
    } catch (error) {
      this.logger.error(
        `không lưu được tóm tắt requestId=${ctx.requestId} sessionId=${ctx.sessionId} ${(error as Error).name}`,
      );
    }
  }
}
