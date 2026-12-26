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
import {
  buildQuestionReport,
  QuestionReport,
  ReportMessage,
} from './question-report';
import {
  buildBridgeReport,
  buildOutcomeReport,
  countedOf,
  gradedSizes,
  GradedSizes,
  groupSizes,
  rollUpCitations,
  SECTION_DEPTH,
  selectLatest,
} from './report-math';
import { ReportSourceService } from './report-source.service';
import {
  BridgeReportView,
  OutcomeReportView,
  ReportAssessment,
} from './report.types';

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

  async questions(
    user: AuthUser,
    assignmentId: string,
  ): Promise<QuestionReport> {
    const assignment = await this.access.findManageable(user, assignmentId);
    const id = String(assignment._id);
    const { messages, escalatedMessageIds } = await this.loadQuestionInput(id);
    return buildQuestionReport({
      assignmentId: id,
      messages,
      escalatedMessageIds,
      now: new Date(),
    });
  }

  // Không kiểm quyền: người gọi đã qua `findManageable`. Chỉ đọc field cần đếm: báo cáo không
  // mang nội dung hay danh tính (spec mục 12.4); `askerOf` chỉ để đếm số người trong server.
  async loadQuestionInput(assignmentId: string): Promise<{
    messages: ReportMessage[];
    escalatedMessageIds: Set<string>;
    askerOf: Map<string, string>;
  }> {
    const sessions = await this.sessionModel
      .find({ assignmentId })
      .select('_id userId')
      .exec();
    const messages = await this.messageModel
      .find({
        sessionId: { $in: sessions.map((s) => s._id) },
        type: 'assistant',
        status: { $exists: true },
      })
      .select(
        'sessionId status citations.kind citations.section citations.sectionNo feedback.rating',
      )
      .lean()
      .exec();
    const escalations = await this.escalationModel
      .find({ assignmentId })
      .select('messageId')
      .exec();
    const userOf = new Map(sessions.map((s) => [String(s._id), s.userId]));
    return {
      messages: messages.map((m) => ({
        id: String(m._id),
        status: m.status,
        citations: m.citations ?? [],
        feedback: m.feedback,
      })),
      escalatedMessageIds: new Set(escalations.map((e) => String(e.messageId))),
      askerOf: new Map(
        messages.map((m) => [
          String(m._id),
          String(userOf.get(String(m.sessionId))),
        ]),
      ),
    };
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

  async bridge(
    user: AuthUser,
    assignmentId: string,
    includeDraft: boolean,
  ): Promise<BridgeReportView> {
    const { view } = await this.bridgeWithGroups(
      user,
      assignmentId,
      includeDraft,
    );
    return view;
  }

  // `groups` và `people` là số người của mỗi nhóm, để che nhóm nhỏ trước khi gửi đi nơi khác; không
  // trả ra trình duyệt. `outcomes` dựng từ cùng một lần đọc, nên số được che đúng là số gửi đi.
  async bridgeWithGroups(
    user: AuthUser,
    assignmentId: string,
    includeDraft: boolean,
  ): Promise<{
    view: BridgeReportView;
    groups: ReturnType<typeof groupSizes>;
    people: GradedSizes;
    outcomes: OutcomeReportView;
  }> {
    const assignment = await this.access.findManageable(user, assignmentId);
    const id = String(assignment._id);
    const now = new Date();
    const [asked, graded, titles] = await Promise.all([
      this.loadQuestionInput(id),
      this.source.loadOutcomeInput(
        assignment,
        countedStatuses(includeDraft),
        now,
      ),
      this.source.loadTitles(assignment),
    ]);
    const { escalatedMessageIds } = asked;
    const staff = await this.source.loadStaff([...asked.askerOf.values()]);
    const askerOf = new Map(
      [...asked.askerOf].filter(([, userId]) => !staff.has(userId)),
    );
    const messages = rollUpCitations(asked.messages, SECTION_DEPTH);
    const groups = groupSizes(messages, escalatedMessageIds, askerOf);
    const view = buildBridgeReport({
      assignmentId: id,
      now,
      depth: SECTION_DEPTH,
      titles,
      questions: buildQuestionReport({
        assignmentId: id,
        messages,
        escalatedMessageIds,
        now,
      }),
      codeAskers: groups.codeAskers,
      criteria: graded.criteria,
      counted: countedOf(selectLatest(graded.submissions), graded.statuses),
    });
    return {
      view,
      groups,
      people: gradedSizes(graded),
      outcomes: buildOutcomeReport(graded),
    };
  }
}
