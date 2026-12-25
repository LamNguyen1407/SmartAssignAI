import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isObjectIdOrHexString } from 'mongoose';
import { apiError } from 'src/common/api-error';
import {
  isDuplicateKeyBulkError,
  isDuplicateKeyError,
} from 'src/common/mongo-errors';
import {
  ChatSession,
  ChatSessionDocument,
} from 'src/model/schemas/chatSession.schema';
import {
  Notification,
  NotificationDocument,
  NotificationKind,
} from 'src/model/schemas/notification.schema';

const LIST_LIMIT = 50;

export const FAQ_WITHDRAWN_NOTE = 'Giảng viên đã rút câu trả lời này.';

// Nội dung FAQ được chép vào `payload.faq` của `escalation_resolved` (K21).
export interface FaqNotice {
  id: string;
  question: string;
  answer: string;
}

export interface NotifyInput {
  kind: NotificationKind;
  assignmentId: string;
  subjectId: string;
  payload: Record<string, unknown>;
}

// Hình của K21; `payload` theo từng `kind` do nơi gọi `notify` dựng.
export interface NotificationView {
  id: string;
  kind: NotificationKind;
  assignmentId: string;
  createdAt: string;
  readAt: string | null;
  payload: Record<string, unknown>;
}

const upsertOf = (userId: string, input: NotifyInput) => {
  const { kind, assignmentId, subjectId, payload } = input;
  return {
    filter: { userId, kind, subjectId },
    update: { $setOnInsert: { assignmentId, payload } },
  };
};

const toView = (
  n: Notification & { _id?: unknown; createdAt?: Date },
): NotificationView => ({
  id: String(n._id),
  kind: n.kind,
  assignmentId: String(n.assignmentId),
  createdAt: n.createdAt.toISOString(),
  readAt: n.readAt?.toISOString() ?? null,
  payload: n.payload,
});

@Injectable()
export class NotificationService {
  constructor(
    @InjectModel(Notification.name)
    private readonly notificationModel: Model<NotificationDocument>,
    @InjectModel(ChatSession.name)
    private readonly sessionModel: Model<ChatSessionDocument>,
  ) {}

  // Idempotent theo {userId, kind, subjectId}: gọi lại không sinh bản thứ hai, không
  // sửa bản cũ.
  async notify(userId: string, input: NotifyInput): Promise<void> {
    const { filter, update } = upsertOf(userId, input);
    try {
      await this.notificationModel
        .updateOne(filter, update, { upsert: true })
        .exec();
    } catch (error) {
      // Hai upsert cùng lúc: bên thua đã có bản ghi của bên kia (C12).
      if (!isDuplicateKeyError(error)) throw error;
    }
    await this.dropForErased([userId], input);
  }

  // Như `notify` cho nhiều người trong một lượt ghi; một người hỏng không chặn người khác.
  async notifyMany(userIds: string[], input: NotifyInput): Promise<number> {
    const unique = [...new Set(userIds)];
    try {
      await this.notificationModel.bulkWrite(
        unique.map((userId) => ({
          updateOne: { ...upsertOf(userId, input), upsert: true },
        })),
        { ordered: false, throwOnValidationError: true },
      );
    } catch (error) {
      if (!isDuplicateKeyBulkError(error)) throw error;
    }
    await this.dropForErased(unique, input);
    return unique.length;
  }

  // Người được báo luôn là chủ một phiên. Phiên mất trong lúc báo (xoá tài khoản, C8) thì gỡ
  // thông báo vừa ghi cho người đó.
  private async dropForErased(
    userIds: string[],
    { kind, subjectId }: NotifyInput,
  ): Promise<void> {
    const sessions = await this.sessionModel
      .find({ userId: { $in: userIds } })
      .select('userId')
      .exec();
    const present = new Set(sessions.map((s) => String(s.userId)));
    const erased = userIds.filter((id) => !present.has(id));
    if (erased.length === 0) return;
    await this.notificationModel
      .deleteMany({ userId: { $in: erased }, kind, subjectId })
      .exec();
  }

  // Mục FAQ đã bị sửa (`next`) hoặc rút (null): thay nội dung trong mọi thông báo đang
  // chép nó và để chúng thành chưa đọc. Ghi xong thì filter không còn khớp nên gọi lại
  // không đổi gì thêm.
  async amendFaq(faqId: string, next: FaqNotice | null): Promise<void> {
    await this.notificationModel
      .updateMany(
        { kind: 'escalation_resolved', 'payload.faq.id': faqId },
        {
          $set: next
            ? { 'payload.faq': next }
            : { 'payload.faq': null, 'payload.note': FAQ_WITHDRAWN_NOTE },
          $unset: { readAt: 1 },
        },
      )
      .exec();
  }

  // Tóm tắt của một phiên bản đề đã bị rút: bỏ nó khỏi mọi thông báo đã gửi.
  async clearSummary(documentId: string): Promise<number> {
    const { modifiedCount } = await this.notificationModel
      .updateMany(
        { kind: 'spec_updated', subjectId: documentId },
        { $set: { 'payload.changeSummary': null } },
      )
      .exec();
    return modifiedCount;
  }

  // Người hỏi của một câu chuyển; null khi phiên đã bị xoá (C7).
  async resolveAskerUserId(sessionId: string): Promise<string | null> {
    const session = await this.sessionModel.findById(sessionId).exec();
    return session ? String(session.userId) : null;
  }

  async list(
    userId: string,
    opts: { unread: boolean },
  ): Promise<NotificationView[]> {
    const notifications = await this.notificationModel
      .find({ userId, ...(opts.unread ? { readAt: { $exists: false } } : {}) })
      .sort({ createdAt: -1, _id: -1 })
      .limit(LIST_LIMIT)
      .exec();
    return notifications.map(toView);
  }

  // Đọc lại giữ thời điểm đọc đầu tiên.
  async markRead(userId: string, id: string): Promise<void> {
    const owned = isObjectIdOrHexString(id)
      ? await this.notificationModel.exists({ _id: id, userId }).exec()
      : null;
    if (!owned) {
      throw apiError('notification_not_found', 'Không tìm thấy thông báo');
    }
    await this.notificationModel
      .updateOne(
        { _id: id, readAt: { $exists: false } },
        { $set: { readAt: new Date() } },
      )
      .exec();
  }
}
