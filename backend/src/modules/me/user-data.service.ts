import { Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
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
import { User } from 'src/model/schemas/user.schema';
import { FileStorage } from '../storage/file-storage';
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
  ) {}

  // Job ở ai-api chỉ được đánh dấu ở đây; người gọi chạy `AiErasureService.drain` sau đó.
  // `submissionIds` chỉ để hỏi dấu còn lại, không đưa ra response hay log.
  async erase(
    userId: string,
  ): Promise<{ deleted: DeletedCounts; submissionIds: string[] }> {
    // JwtStrategy không đọc `User`: cookie của tài khoản đã xoá vẫn qua guard.
    if (!(await this.userModel.exists({ _id: userId }).exec())) {
      throw new UnauthorizedException('Tài khoản không còn tồn tại');
    }
    const { submissionIds, ...submissions } =
      await this.eraseSubmissions(userId);
    const chat = await this.eraseChat(userId);
    const count = async (model: Model<any>) =>
      (await model.deleteMany({ userId }).exec()).deletedCount;
    const notifications = await count(this.notificationModel);
    const quotas =
      (await count(this.chatQuotaModel)) +
      (await count(this.selfCheckQuotaModel));
    const tokens =
      (await count(this.refreshTokenModel)) +
      (await count(this.resetTokenModel));
    const account = (await this.userModel.deleteMany({ _id: userId }).exec())
      .deletedCount;
    return {
      deleted: {
        ...chat,
        notifications,
        quotas,
        tokens,
        ...submissions,
        account,
      },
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

    const escalations = await this.escalationModel
      .deleteMany(ofSessions)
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
