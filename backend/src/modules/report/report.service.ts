import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { ASSESSMENT_STATUSES } from 'src/model/schemas/assessment.schema';
import {
  ChatSession,
  ChatSessionDocument,
} from 'src/model/schemas/chatSession.schema';
import {
  Escalation,
  EscalationDocument,
} from 'src/model/schemas/escalation.schema';
import { Message, MessageDocument } from 'src/model/schemas/message.schema';
import { AssignmentAccess, AuthUser } from '../assignment/assignment-access';
import { buildQuestionReport, QuestionReport } from './question-report';
import { buildOutcomeReport } from './report-math';
import { ReportSourceService } from './report-source.service';
import { OutcomeReportView, ReportAssessment } from './report.types';

const countedStatuses = (includeDraft: boolean): ReportAssessment['status'][] =>
  ASSESSMENT_STATUSES.filter((status) => includeDraft || status !== 'draft');

@Injectable()
export class ReportService {
  constructor(
    @InjectModel(ChatSession.name)
    private readonly sessionModel: Model<ChatSessionDocument>,
    @InjectModel(Message.name)
    private readonly messageModel: Model<MessageDocument>,
    @InjectModel(Escalation.name)
    private readonly escalationModel: Model<EscalationDocument>,
    private readonly access: AssignmentAccess,
    private readonly source: ReportSourceService,
  ) {}

  // Chỉ đọc field cần đếm: báo cáo không mang nội dung hay danh tính (spec mục 12.4).
  async questions(
    user: AuthUser,
    assignmentId: string,
  ): Promise<QuestionReport> {
    const assignment = await this.access.findManageable(user, assignmentId);
    const id = String(assignment._id);
    const sessions = await this.sessionModel
      .find({ assignmentId: id })
      .select('_id')
      .exec();
    const messages = await this.messageModel
      .find({
        sessionId: { $in: sessions.map((s) => s._id) },
        type: 'assistant',
        status: { $exists: true },
      })
      .select(
        'status citations.kind citations.section citations.sectionNo feedback.rating',
      )
      .lean()
      .exec();
    const escalations = await this.escalationModel
      .find({ assignmentId: id })
      .select('messageId')
      .exec();
    return buildQuestionReport({
      assignmentId: id,
      messages: messages.map((m) => ({
        id: String(m._id),
        status: m.status,
        citations: m.citations ?? [],
        feedback: m.feedback,
      })),
      escalatedMessageIds: new Set(escalations.map((e) => String(e.messageId))),
      now: new Date(),
    });
  }

  async outcomes(
    user: AuthUser,
    assignmentId: string,
    includeDraft: boolean,
  ): Promise<OutcomeReportView> {
    const assignment = await this.access.findManageable(user, assignmentId);
    return buildOutcomeReport(
      await this.source.loadOutcomeInput(
        assignment,
        countedStatuses(includeDraft),
        new Date(),
      ),
    );
  }
}
