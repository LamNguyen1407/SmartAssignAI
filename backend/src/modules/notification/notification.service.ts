import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isObjectIdOrHexString } from 'mongoose';
import { apiError } from 'src/common/api-error';
import { isDuplicateKeyError } from 'src/common/mongo-errors';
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
    const { kind, assignmentId, subjectId, payload } = input;
    try {
      await this.notificationModel
        .updateOne(
          { userId, kind, subjectId },
          { $setOnInsert: { assignmentId, payload } },
          { upsert: true },
        )
        .exec();
    } catch (error) {
      // Hai upsert cùng lúc: bên thua đã có bản ghi của bên kia (C12).
      if (!isDuplicateKeyError(error)) throw error;
    }
  }

  async notifyMany(userIds: string[], input: NotifyInput): Promise<number> {
    const unique = [...new Set(userIds)];
    for (const userId of unique) await this.notify(userId, input);
    return unique.length;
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
