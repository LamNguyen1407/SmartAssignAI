import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { apiError } from 'src/common/api-error';
import { quotaDay } from 'src/common/quota-day';
import { SELF_CHECK_CONFIG, SelfCheckConfig } from 'src/config/self-check';
import {
  SelfCheckQuota,
  SelfCheckQuotaDocument,
} from 'src/model/schemas/selfCheckQuota.schema';
import { Role } from 'src/model/schemas/user.schema';
import { AuthUser } from '../assignment/assignment-access';
import { AccountService } from '../me/account.service';

export const SELF_CHECK_CLOCK = 'SELF_CHECK_CLOCK';

const MONGO_DUPLICATE_KEY = 11000;

export interface SelfCheckTicket {
  userId: string;
  day: string;
}

export interface QuotaStatus {
  used: number;
  limit: number | null;
  remaining: number | null;
  resetAt: string;
}

// Giảng viên và admin cần thử cấu hình nên không bị đếm (D19).
const isExempt = (user: AuthUser) =>
  user.role === Role.LECTURE || user.role === Role.ADMIN;

@Injectable()
export class SelfCheckQuotaService {
  private readonly logger = new Logger(SelfCheckQuotaService.name);

  constructor(
    @InjectModel(SelfCheckQuota.name)
    private readonly quotaModel: Model<SelfCheckQuotaDocument>,
    @Inject(SELF_CHECK_CONFIG) private readonly config: SelfCheckConfig,
    @Inject(SELF_CHECK_CLOCK) private readonly clock: () => Date,
    private readonly accounts: AccountService,
  ) {}

  // Trả null khi vai trò được miễn; ném 429 khi đã hết lượt của ngày.
  // Tách hai bước vì một upsert có `$lt` sẽ lỗi trùng khoá khi đã hết lượt.
  async consume(user: AuthUser): Promise<SelfCheckTicket | null> {
    if (isExempt(user)) return null;
    const now = this.clock();
    const { day, resetAt } = quotaDay(now);
    const ticket: SelfCheckTicket = { userId: user.userId, day };
    await this.ensureCounter(ticket, now);

    const limit = this.config.dailyQuota;
    const updated = await this.quotaModel
      .findOneAndUpdate(
        { ...ticket, count: { $lt: limit } },
        { $inc: { count: 1 } },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw apiError(
        'self_check_quota_exceeded',
        `Bạn đã dùng hết ${limit} lượt tự kiểm tra của hôm nay. Lượt được làm mới lúc 00:00 giờ Việt Nam.`,
        { limit, resetAt: resetAt.toISOString() },
      );
    }
    return ticket;
  }

  // Không ném: hoàn lượt thất bại không được che kết quả của lần nộp.
  async refund(ticket: SelfCheckTicket | null): Promise<void> {
    if (!ticket) return;
    try {
      await this.quotaModel
        .updateOne({ ...ticket, count: { $gt: 0 } }, { $inc: { count: -1 } })
        .exec();
    } catch (error) {
      this.logger.error(
        `self_check_refund_failed day=${ticket.day} ${(error as Error).name}`,
      );
    }
  }

  async status(user: AuthUser): Promise<QuotaStatus> {
    const { day, resetAt } = quotaDay(this.clock());
    const reset = resetAt.toISOString();
    if (isExempt(user)) {
      return { used: 0, limit: null, remaining: null, resetAt: reset };
    }
    const counter = await this.quotaModel
      .findOne({ userId: user.userId, day })
      .exec();
    const used = counter?.count ?? 0;
    const limit = this.config.dailyQuota;
    return {
      used,
      limit,
      remaining: Math.max(0, limit - used),
      resetAt: reset,
    };
  }

  private async ensureCounter(
    ticket: SelfCheckTicket,
    now: Date,
  ): Promise<void> {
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
