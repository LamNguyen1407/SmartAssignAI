import { MongooseModule, getConnectionToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Connection, Types } from 'mongoose';
import { AI_SERVICE_CONFIG } from 'src/config/ai-service';
import {
  Assignment,
  AssignmentSchema,
} from 'src/model/schemas/assignment.schema';
import {
  ChatSession,
  ChatSessionSchema,
} from 'src/model/schemas/chatSession.schema';
import {
  Escalation,
  EscalationSchema,
} from 'src/model/schemas/escalation.schema';
import { Message, MessageSchema } from 'src/model/schemas/message.schema';
import { describeMongo, randomDbName } from '../../../test/helpers/mongo-test';
import { AiClientService } from '../ai/ai-client.service';
import { MessageActionsService } from './message-actions.service';

describeMongo('MessageActionsService.escalate (MongoDB)', (uri) => {
  let moduleRef: TestingModule;
  let connection: Connection;
  let service: MessageActionsService;
  const userId = new Types.ObjectId().toHexString();

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(uri, { dbName: randomDbName() }),
        MongooseModule.forFeature([
          { name: Assignment.name, schema: AssignmentSchema },
          { name: ChatSession.name, schema: ChatSessionSchema },
          { name: Escalation.name, schema: EscalationSchema },
          { name: Message.name, schema: MessageSchema },
        ]),
      ],
      providers: [
        MessageActionsService,
        { provide: AiClientService, useValue: {} },
        {
          provide: AI_SERVICE_CONFIG,
          useValue: { userRefSecret: 'S'.repeat(32) },
        },
      ],
    }).compile();
    connection = moduleRef.get<Connection>(getConnectionToken());
    service = moduleRef.get(MessageActionsService);
    await Promise.all(Object.values(connection.models).map((m) => m.init()));
  });

  afterAll(async () => {
    try {
      await connection?.dropDatabase();
    } finally {
      await moduleRef?.close();
    }
  });

  // Hai cặp hỏi-đáp ghi bằng `insertMany` như ChatStreamService.finish.
  async function seedSession(): Promise<string[]> {
    const session = await connection.model(ChatSession.name).create({
      courseId: new Types.ObjectId(),
      userId,
      title: 'Phiên',
      assignmentId: new Types.ObjectId(),
    });
    const answers: string[] = [];
    for (const n of [1, 2]) {
      const [, answer] = await connection.model(Message.name).insertMany([
        { sessionId: session._id, type: 'user', content: `Câu hỏi ${n}` },
        {
          sessionId: session._id,
          type: 'assistant',
          content: `Trả lời ${n}`,
          status: 'not_in_spec',
        },
      ]);
      answers.push(String(answer._id));
    }
    return answers;
  }

  it('creates one escalation when two requests race', async () => {
    const escalations = connection.model(Escalation.name);
    for (let round = 0; round < 5; round++) {
      const [answerId] = await seedSession();
      const results = await Promise.all([
        service.escalate(userId, answerId),
        service.escalate(userId, answerId),
      ]);
      expect(results.map((r) => r.created).sort()).toEqual([false, true]);
      expect(results[0].view).toEqual(results[1].view);
      expect(await escalations.countDocuments({ messageId: answerId })).toBe(1);
    }
  });

  it('captures the question of the escalated turn, not of another one', async () => {
    const [first, second] = await seedSession();
    await service.escalate(userId, first);
    await service.escalate(userId, second);
    const questionOf = async (messageId: string) =>
      (await connection.model(Escalation.name).findOne({ messageId })).question;
    expect(await questionOf(first)).toBe('Câu hỏi 1');
    expect(await questionOf(second)).toBe('Câu hỏi 2');
  });
});
