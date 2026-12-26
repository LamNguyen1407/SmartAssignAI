import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isObjectIdOrHexString } from 'mongoose';
import {
  ChatSession,
  ChatSessionDocument,
} from 'src/model/schemas/chatSession.schema';
import { Message, MessageDocument } from 'src/model/schemas/message.schema';
import { apiError } from 'src/common/api-error';
import { AccountService } from '../me/account.service';
import { AssignmentAccess, AuthUser } from '../assignment/assignment-access';

// Tiêu đề tạm tới khi câu đầu có `suggestedTitle` (F1).
export const NEW_SESSION_TITLE = 'Cuộc hội thoại mới';

// Phiên cũ không có assignmentId nên populate cho ra `null`/thiếu (K9: chỉ xem).
const ASSIGNMENT_POPULATE = {
  path: 'assignmentId',
  model: 'Assignment',
  select: 'title status',
};

// Bản tóm tắt do model viết cho lượt hỏi sau, chưa qua bộ chặn code nên không trả cho trình duyệt.
const HIDE_SUMMARY = '-summaryContext -summarizedUntil';

@Injectable()
export class ChatService {
  constructor(
    @InjectModel(ChatSession.name)
    private chatSessionModel: Model<ChatSessionDocument>,
    @InjectModel(Message.name) private messageModel: Model<MessageDocument>,
    private readonly assignmentAccess: AssignmentAccess,
    private readonly accounts: AccountService,
  ) {}

  async checkChatSessionOwner(chatSessionID: string, userId: string) {
    if (!isObjectIdOrHexString(chatSessionID)) {
      throw new NotFoundException('Chat session not found');
    }
    const owned = await this.chatSessionModel
      .exists({ _id: chatSessionID, userId })
      .exec();
    if (!owned) {
      throw new NotFoundException('Chat session not found');
    }
  }

  async deleteChatSession(chatSessionID: string) {
    const session = await this.chatSessionModel.findById(chatSessionID).exec();
    if (!session) {
      return false;
    }
    // Tin chỉ tìm được qua phiên: xoá tin trước để lỗi giữa chừng thì xoá lại được, và xoá lần nữa
    // khi phiên đã mất vì một câu trả lời có thể vừa được lưu.
    const eraseMessages = () =>
      this.messageModel.deleteMany({ sessionId: chatSessionID }).exec();
    await eraseMessages();
    await this.chatSessionModel.findByIdAndDelete(chatSessionID).exec();
    await eraseMessages();
    return true;
  }

  async getMessagesBySession(
    sessionId: string,
    start: number = 0,
    end: number = 0,
  ) {
    const session = await this.chatSessionModel.findById(sessionId).exec();
    if (!session) {
      throw new NotFoundException('Chat session not found');
    }
    const msgs = await this.messageModel
      .find({ sessionId })
      .sort({ createdAt: -1, _id: -1 })
      .skip(start)
      .limit(end)
      .exec();
    return msgs.reverse();
  }

  async create(objs: {
    userID: any;
    courseId: string;
    title: string;
    assignmentId?: string;
  }) {
    return await new this.chatSessionModel({
      courseId: objs.courseId,
      userId: objs.userID,
      title: objs.title,
      ...(objs.assignmentId ? { assignmentId: objs.assignmentId } : {}),
    }).save();
  }

  // Bài không thấy → 404; bài không `open` hoặc thiếu đề hiện hành → 409.
  async createAssignmentSession(user: AuthUser, assignmentId: string) {
    const assignment = await this.assignmentAccess.findVisible(
      user,
      assignmentId,
    );
    if (assignment.status !== 'open' || !assignment.currentSpecId) {
      throw apiError(
        'assignment_unavailable',
        'Bài tập lớn chưa sẵn sàng để hỏi đáp',
      );
    }
    const session = await this.create({
      userID: user.userId,
      courseId: assignment.courseId,
      title: NEW_SESSION_TITLE,
      assignmentId: String(assignment._id),
    });
    await this.accounts.confirmWrite(user.userId, () =>
      this.chatSessionModel.deleteMany({ _id: session._id }).exec(),
    );
    return session;
  }

  async getChatSession(userId: string) {
    const chatSession = await this.chatSessionModel
      .find({ userId })
      .select(HIDE_SUMMARY)
      .sort({ createdAt: -1 })
      .populate({
        path: 'courseId',
        model: 'Course',
        select: 'name',
      })
      .populate(ASSIGNMENT_POPULATE)
      .exec();

    return chatSession;
  }

  async getChatSessionByID(id: string) {
    return await this.chatSessionModel
      .findById(id)
      .select(HIDE_SUMMARY)
      .populate({ path: 'courseId', model: 'Course', select: 'name' })
      .populate(ASSIGNMENT_POPULATE)
      .exec();
  }
}
