import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'crypto';
import { Model } from 'mongoose';
import { isDuplicateKeyBulkError } from 'src/common/mongo-errors';
import { PendingErasure } from 'src/model/schemas/pendingErasure.schema';
import {
  AiClientService,
  AiServiceRejectedError,
  AiServiceUnavailableError,
} from '../ai/ai-client.service';
import { logAiError } from '../ai/log-ai-error';

const DRAIN_BATCH_SIZE = 100;
const DRAIN_INTERVAL_MS = 10 * 60 * 1000;

// Xoá job chấm ở ai-api theo dấu `pendingerasures`: ai-api tắt thì dấu ở lại và được thử lại (C8).
// Hai tiến trình cùng chạy vẫn đúng vì C18 idempotent. Log không bao giờ có id bài.
@Injectable()
export class AiErasureService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(AiErasureService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    @InjectModel(PendingErasure.name)
    private readonly markModel: Model<PendingErasure>,
    private readonly ai: AiClientService,
  ) {}

  // Không chờ, để ai-api chậm không chặn khởi động.
  onApplicationBootstrap(): void {
    void this.drainOnSchedule();
    this.timer = setInterval(
      () => void this.drainOnSchedule(),
      DRAIN_INTERVAL_MS,
    ).unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  async mark(submissionIds: string[]): Promise<void> {
    if (submissionIds.length === 0) return;
    const createdAt = new Date();
    try {
      await this.markModel.bulkWrite(
        submissionIds.map((submissionId) => ({
          updateOne: {
            filter: { submissionId },
            // Đánh dấu lại thì đổi `createdAt`, để lượt dọn đang chạy không gỡ mất dấu mới.
            update: { $set: { createdAt } },
            upsert: true,
          },
        })),
        { ordered: false },
      );
    } catch (error) {
      // Hai lần đánh dấu cùng lúc: dấu đã có.
      if (!isDuplicateKeyBulkError(error)) throw error;
    }
  }

  // Có `submissionIds` thì chỉ dọn và đếm dấu của các bài đó.
  async drain(
    requestId: string,
    submissionIds?: string[],
  ): Promise<{ done: number; left: number }> {
    const scope = submissionIds ? { submissionId: { $in: submissionIds } } : {};
    const marks = await this.markModel
      .find(scope)
      .sort({ createdAt: 1, _id: 1 })
      .limit(DRAIN_BATCH_SIZE)
      .lean()
      .exec();
    if (marks.length === 0) return { done: 0, left: 0 };

    let done = 0;
    for (const { submissionId, createdAt } of marks) {
      try {
        await this.ai.deleteAssessment(submissionId, requestId);
        await this.markModel.deleteMany({ submissionId, createdAt }).exec();
        done += 1;
      } catch (error) {
        this.logFailure(error, requestId);
        if (error instanceof AiServiceUnavailableError) break;
      }
    }
    const left = await this.markModel.countDocuments(scope).exec();
    this.logger.log(
      `ai_erasure done=${done} left=${left} requestId=${requestId}`,
    );
    return { done, left };
  }

  // Của bất kỳ ai: dấu không cho biết nó là của người nào.
  async hasMarks(): Promise<boolean> {
    return !!(await this.markModel.exists({}).exec());
  }

  private async drainOnSchedule(): Promise<void> {
    const requestId = randomUUID();
    try {
      await this.drain(requestId);
    } catch (error) {
      this.logger.error(
        `ai_erasure lỗi requestId=${requestId} ${(error as Error).name}`,
      );
    }
  }

  private logFailure(error: unknown, requestId: string): void {
    if (
      error instanceof AiServiceUnavailableError ||
      error instanceof AiServiceRejectedError
    ) {
      logAiError(this.logger, error, `ai_erasure requestId=${requestId}`);
    } else {
      this.logger.error(
        `ai_erasure không xoá được dấu requestId=${requestId} ${(error as Error).name}`,
      );
    }
  }
}
