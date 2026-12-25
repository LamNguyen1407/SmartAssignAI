import { Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { apiError } from 'src/common/api-error';
import { AI_SERVICE_CONFIG, AiServiceConfig } from 'src/config/ai-service';
import { Assessment } from 'src/model/schemas/assessment.schema';
import { ChatQuota } from 'src/model/schemas/chatQuota.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { Escalation } from 'src/model/schemas/escalation.schema';
import { Message } from 'src/model/schemas/message.schema';
import { Notification } from 'src/model/schemas/notification.schema';
import { RefreshToken } from 'src/model/schemas/refreshToken.schema';
import { ResetToken } from 'src/model/schemas/resetToken.schema';
import { SelfCheckQuota } from 'src/model/schemas/selfCheckQuota.schema';
import { Submission } from 'src/model/schemas/submission.schema';
import { Role, User } from 'src/model/schemas/user.schema';
import { toUserRef } from '../chat/user-ref';
import { FileStorage } from '../storage/file-storage';
import { accountGone } from './account.service';
import { AiErasureService } from './ai-erasure.service';

export type DeletedCounts = {
  chatSessions: number;
  messages: number;
  escalations: number;
  notifications: number;
  quotas: number;
  tokens: number;
  submissions: number;
  assessments: number;
  files: number;
  account: number;
};

type OwnedCounts = Omit<DeletedCounts, 'account'>;

export const roleNotSupported = () =>
  apiError(
    'role_not_supported',
    'Chỉ tài khoản sinh viên tự xoá được dữ liệu của mình',
  );

// Xoá dữ liệu của một sinh viên (C8). Bản ghi con luôn mất trước bản ghi cho biết khoá của nó và
// tài khoản mất sau cùng, nên lỗi giữa chừng thì gọi lại xoá nốt.
@Injectable()
export class UserDataService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<User>,
    @InjectModel(Submission.name)
    private readonly submissionModel: Model<Submission>,
    @InjectModel(Assessment.name)
    private readonly assessmentModel: Model<Assessment>,
    @InjectModel(ChatSession.name)
    private readonly sessionModel: Model<ChatSession>,
    @InjectModel(Message.name) private readonly messageModel: Model<Message>,
    @InjectModel(Escalation.name)
    private readonly escalationModel: Model<Escalation>,
    @InjectModel(Notification.name)
    private readonly notificationModel: Model<Notification>,
    @InjectModel(ChatQuota.name)
    private readonly chatQuotaModel: Model<ChatQuota>,
    @InjectModel(SelfCheckQuota.name)
    private readonly selfCheckQuotaModel: Model<SelfCheckQuota>,
    @InjectModel(RefreshToken.name)
    private readonly refreshTokenModel: Model<RefreshToken>,
    @InjectModel(ResetToken.name)
    private readonly resetTokenModel: Model<ResetToken>,
    private readonly storage: FileStorage,
    private readonly erasure: AiErasureService,
    @Inject(AI_SERVICE_CONFIG) private readonly config: AiServiceConfig,
  ) {}

  // Job ở ai-api chỉ được đánh dấu ở đây; người gọi chạy `AiErasureService.drain` sau đó.
  // `submissionIds` chỉ để hỏi dấu còn lại, không đưa ra response hay log. `retried`: lần trước bỏ dở,
  // có thể đã xoá bài nên `submissionIds` thiếu.
  async erase(userId: string): Promise<{
    deleted: DeletedCounts;
    submissionIds: string[];
    retried: boolean;
  }> {
    const user = await this.userModel
      .findById(userId)
      .select('role eraseStartedAt')
      .exec();
    if (!user) throw accountGone();
    // Vai trong token có thể đã cũ.
    if (user.role !== Role.USER) throw roleNotSupported();

    const retried = !!user.eraseStartedAt;
    if (!retried) {
      await this.userModel
        .updateOne({ _id: userId }, { $set: { eraseStartedAt: new Date() } })
        .exec();
    }

    const first = await this.eraseOwned(userId);
    const account = (await this.userModel.deleteMany({ _id: userId }).exec())
      .deletedCount;
    // Request đang bay kiểm tài khoản sau khi ghi (`AccountService.confirmWrite`). Request nào còn
    // thấy tài khoản thì đã ghi xong trước dòng trên, nên lượt này dọn nốt.
    const late = await this.eraseOwned(userId);
    const deleted = { ...first.deleted, account };
    for (const [key, count] of Object.entries(late.deleted)) {
      deleted[key as keyof OwnedCounts] += count;
    }
    return {
      deleted,
      submissionIds: [...first.submissionIds, ...late.submissionIds],
      retried,
    };
  }

  private async eraseOwned(
    userId: string,
  ): Promise<{ deleted: OwnedCounts; submissionIds: string[] }> {
    const chat = await this.eraseChat(userId);
    const count = async (model: Model<any>) =>
      (await model.deleteMany({ userId }).exec()).deletedCount;
    const notifications = await count(this.notificationModel);
    const quotas =
      (await count(this.chatQuotaModel)) +
      (await count(this.selfCheckQuotaModel));
    // Sau dữ liệu khác: lỗi ở các bước trên thì lần gọi lại vẫn còn bài để biết phải xoá job nào.
    const { submissionIds, ...submissions } =
      await this.eraseSubmissions(userId);
    // Sau cùng: lỗi giữa chừng thì sinh viên vẫn gia hạn được đăng nhập để thử lại.
    const tokens =
      (await count(this.refreshTokenModel)) +
      (await count(this.resetTokenModel));
    return {
      deleted: { ...chat, notifications, quotas, tokens, ...submissions },
      submissionIds,
    };
  }

  private async eraseSubmissions(userId: string): Promise<
    Pick<DeletedCounts, 'submissions' | 'assessments' | 'files'> & {
      submissionIds: string[];
    }
  > {
    const submissions = await this.submissionModel
      .find({ source: 'student', uploadedBy: userId })
      .select('files.storageId')
      .lean()
      .exec();
    const ids = submissions.map(({ _id }) => String(_id));
    await this.erasure.mark(ids);
    const files = submissions.flatMap((submission) => submission.files);
    for (const { storageId } of files) await this.storage.delete(storageId);

    const eraseAssessments = async () =>
      (
        await this.assessmentModel
          .deleteMany({ submissionId: { $in: ids } })
          .exec()
      ).deletedCount;
    const assessments = await eraseAssessments();
    const { deletedCount } = await this.submissionModel
      .deleteMany({ _id: { $in: ids } })
      .exec();
    // Một lượt xoá job chạy xen giữa đã gỡ dấu, còn bài lúc đó vẫn gửi lại được.
    await this.erasure.mark(ids);
    // Một lượt đọc danh sách đang bay có thể vừa tạo lại bản đánh giá từ kết quả job.
    const recreated = await eraseAssessments();
    return {
      submissionIds: ids,
      submissions: deletedCount,
      assessments: assessments + recreated,
      files: files.length,
    };
  }

  private async eraseChat(
    userId: string,
  ): Promise<Pick<DeletedCounts, 'chatSessions' | 'messages' | 'escalations'>> {
    const sessions = await this.sessionModel
      .find({ userId })
      .select('_id')
      .lean()
      .exec();
    const ids = sessions.map(({ _id }) => String(_id));
    const ofSessions = { sessionId: { $in: ids } };
    const eraseMessages = async () =>
      (await this.messageModel.deleteMany(ofSessions).exec()).deletedCount;

    // Theo cả `askerRef`: xoá phiên không xoá câu đã chuyển cho giảng viên.
    const askerRef = toUserRef(userId, this.config.userRefSecret);
    const escalations = await this.escalationModel
      .deleteMany({ $or: [ofSessions, { askerRef }] })
      .exec();
    const messages = await eraseMessages();
    const { deletedCount } = await this.sessionModel
      .deleteMany({ _id: { $in: ids } })
      .exec();
    // Câu trả lời đang phát có thể vừa được lưu.
    const lateMessages = await eraseMessages();
    return {
      chatSessions: deletedCount,
      messages: messages + lateMessages,
      escalations: escalations.deletedCount,
    };
  }
}
