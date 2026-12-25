import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { apiError } from 'src/common/api-error';
import { quotaDay } from 'src/common/quota-day';
import { CHAT_LIMITS_CONFIG, ChatLimitsConfig } from 'src/config/chat-limits';
import {
  ChatQuota,
  ChatQuotaDocument,
} from 'src/model/schemas/chatQuota.schema';
import { AuthUser } from '../assignment/assignment-access';
import { AccountService } from '../me/account.service';

export type Clock = () => Date;
export const QUOTA_CLOCK = 'QUOTA_CLOCK';

const MONGO_DUPLICATE_KEY = 11000;

export interface QuotaTicket {
  userId: string;
  day: string;
}

@Injectable()
export class ChatQuotaService {
  private readonly logger = new Logger(ChatQuotaService.name);

  constructor(
    @InjectModel(ChatQuota.name)
    private readonly quotaModel: Model<ChatQuotaDocument>,
    @Inject(CHAT_LIMITS_CONFIG) private readonly limits: ChatLimitsConfig,
    @Inject(QUOTA_CLOCK) private readonly clock: Clock,
    private readonly accounts: AccountService,
  ) {}

  // Trả null khi vai trò được miễn; ném 429 khi đã hết lượt của ngày.
  // Tách hai bước vì một upsert có `$lt` sẽ lỗi trùng khoá khi đã hết lượt.
  async consume(user: AuthUser): Promise<QuotaTicket | null> {
    if (this.limits.exemptRoles.includes(user.role)) return null;
    const now = this.clock();
    const { day, resetAt } = quotaDay(now);
    const ticket: QuotaTicket = { userId: user.userId, day };
    await this.ensureCounter(ticket, now);

    const limit = this.limits.dailyQuota;
    const updated = await this.quotaModel
      .findOneAndUpdate(
        { ...ticket, count: { $lt: limit } },
        { $inc: { count: 1 } },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw apiError(
        'daily_quota_exceeded',
        `Bạn đã dùng hết ${limit} câu hỏi của hôm nay. Lượt hỏi được làm mới lúc 00:00 giờ Việt Nam.`,
        { limit, resetAt: resetAt.toISOString() },
      );
    }
    return ticket;
  }

  // Không ném: trả lượt thất bại không được che kết quả của câu hỏi. Trả `true` khi đã trả xong.
  async refund(
    ticket: QuotaTicket | null,
    requestId: string,
  ): Promise<boolean> {
    if (!ticket) return false;
    try {
      await this.quotaModel
        .updateOne({ ...ticket, count: { $gt: 0 } }, { $inc: { count: -1 } })
        .exec();
      return true;
    } catch (error) {
      this.logger.error(
        `quota_refund_failed day=${ticket.day} requestId=${requestId} ${(error as Error).name}`,
      );
      return false;
    }
  }

  private async ensureCounter(ticket: QuotaTicket, now: Date): Promise<void> {
    let created = false;
    try {
      const { upsertedCount } = await this.quotaModel
        .updateOne(
          { ...ticket },
          { $setOnInsert: { count: 0, createdAt: now } },
          { upsert: true },
        )
        .exec();
      created = upsertedCount > 0;
    } catch (error) {
      // Request song song vừa tạo cùng bản ghi.
      if ((error as { code?: number }).code !== MONGO_DUPLICATE_KEY) {
        throw error;
      }
    }
    if (created) {
      await this.accounts.confirmWrite(ticket.userId, () =>
        this.quotaModel.deleteMany({ ...ticket }).exec(),
      );
    }
  }
}
