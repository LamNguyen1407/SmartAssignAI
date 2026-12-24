import mongoose from 'mongoose';
import { AssignmentSchema } from './assignment.schema';
import { ChatSessionSchema } from './chatSession.schema';
import { CourseSchema } from './course.schema';
import { CriterionSchema } from './criterion.schema';
import { DocumentFileSchema } from './document.schema';
import { EscalationSchema } from './escalation.schema';
import { FaqEntrySchema } from './faqEntry.schema';
import { MessageSchema } from './message.schema';
import { NotificationSchema } from './notification.schema';

const oid = () => new mongoose.Types.ObjectId();

// validateSync không cần kết nối Mongo.
const AssignmentM = mongoose.model('T_Assignment', AssignmentSchema);
const DocumentM = mongoose.model('T_DocumentFile', DocumentFileSchema);
const CourseM = mongoose.model('T_Course', CourseSchema);
const CriterionM = mongoose.model('T_Criterion', CriterionSchema);
const MessageM = mongoose.model('T_Message', MessageSchema);
const EscalationM = mongoose.model('T_Escalation', EscalationSchema);
const FaqEntryM = mongoose.model('T_FaqEntry', FaqEntrySchema);
const NotificationM = mongoose.model('T_Notification', NotificationSchema);

const legacyDocument = () => ({
  courseId: oid(),
  filename: 'a.pdf',
  mimetype: 'application/pdf',
  size: 10,
  userId: oid(),
});

const legacyMessage = () => ({
  sessionId: oid(),
  type: 'assistant',
  content: 'xin chào',
});

describe('Assignment schema', () => {
  const valid = () => ({
    courseId: oid(),
    semester: 'HK251',
    index: 1,
    title: 'Trạm sạc',
  });

  it('requires a title', () => {
    const doc = new AssignmentM({ ...valid(), title: undefined });
    expect(doc.validateSync()?.errors.title).toBeDefined();
  });

  it('defaults status to draft, specVersionSeq and faqSeq to 0', () => {
    const doc = new AssignmentM(valid());
    expect(doc.validateSync()).toBeUndefined();
    expect(doc.status).toBe('draft');
    expect(doc.specVersionSeq).toBe(0);
    expect(doc.faqSeq).toBe(0);
  });

  it('rejects an unknown status', () => {
    const doc = new AssignmentM({ ...valid(), status: 'x' });
    expect(doc.validateSync()?.errors.status).toBeDefined();
  });

  it('rejects index below 1', () => {
    const doc = new AssignmentM({ ...valid(), index: 0 });
    expect(doc.validateSync()?.errors.index).toBeDefined();
  });

  it('defaults outcomes to an empty list at revision 0, without a threshold', () => {
    const doc = new AssignmentM(valid());
    expect(doc.toObject()).toMatchObject({ outcomes: [], outcomesRevision: 0 });
    expect(doc.outcomeThreshold).toBeUndefined();
  });

  it.each([-0.1, 1.5])('rejects outcomeThreshold %d', (outcomeThreshold) => {
    const doc = new AssignmentM({ ...valid(), outcomeThreshold });
    expect(doc.validateSync()?.errors.outcomeThreshold).toBeDefined();
  });
});

describe('Course schema', () => {
  it('still accepts a legacy course and defaults its outcomes', () => {
    const doc = new CourseM({ name: 'KTLT', id: 'CO1' });
    expect(doc.validateSync()).toBeUndefined();
    expect(doc.toObject()).toMatchObject({ outcomes: [], outcomesRevision: 0 });
  });

  it('keeps outcomes without an _id of their own', () => {
    const outcomes = [{ code: 'L.O.1', description: 'Mô tả' }];
    const doc = new CourseM({ name: 'KTLT', id: 'CO1', outcomes });
    expect(doc.toObject().outcomes).toEqual(outcomes);
  });
});

describe('Criterion schema', () => {
  const valid = () => ({
    assignmentId: oid(),
    code: 'T1',
    title: 'Chạy đúng',
    evidence: 'tests',
    outcomeCodes: ['CĐR1'],
    config: { groups: [oid().toHexString()] },
  });

  it('fills in the defaults', () => {
    const doc = new CriterionM(valid());
    expect(doc.validateSync()).toBeUndefined();
    expect(doc.toObject()).toMatchObject({
      description: '',
      levels: [],
      specSections: [],
      weight: 1,
      threshold: 0.5,
      revision: 0,
    });
  });

  it.each([
    ['assignmentId', undefined],
    ['evidence', 'manual'],
  ])('rejects %s = %s', (field, value) => {
    const doc = new CriterionM({ ...valid(), [field]: value });
    expect(doc.validateSync()?.errors[field]).toBeDefined();
  });

  it('is stored in `criteria` with a unique code per assignment', () => {
    expect(CriterionSchema.get('collection')).toBe('criteria');
    expect(CriterionSchema.indexes()).toContainEqual([
      { assignmentId: 1, code: 1 },
      expect.objectContaining({ unique: true }),
    ]);
  });
});

describe('DocumentFile schema', () => {
  it('still accepts a legacy document', () => {
    expect(new DocumentM(legacyDocument()).validateSync()).toBeUndefined();
  });

  it('rejects an unknown ingestStatus', () => {
    const doc = new DocumentM({ ...legacyDocument(), ingestStatus: 'done' });
    expect(doc.validateSync()?.errors.ingestStatus).toBeDefined();
  });

  it('accepts the v2 spec fields', () => {
    const doc = new DocumentM({
      ...legacyDocument(),
      assignmentId: oid(),
      kind: 'spec',
      format: 'md',
      version: 1,
      language: 'vi',
      storageId: oid().toHexString(),
      ingestStatus: 'queued',
    });
    expect(doc.validateSync()).toBeUndefined();
    expect(doc.language).toBe('vi');
  });

  it('accepts the version diff fields and checks the summary status', () => {
    const legacy = new DocumentM(legacyDocument()).toObject();
    expect(legacy).not.toHaveProperty('previousDocumentId');
    expect(legacy).not.toHaveProperty('versionDiff');
    expect(legacy.changeSummary).toBeNull();

    const withStatus = (status: string) =>
      new DocumentM({
        ...legacyDocument(),
        previousDocumentId: oid(),
        versionDiff: { sections: [] },
        changeSummary: { text: 'x', source: 'llm', status, model: 'fake-aux' },
      });
    expect(withStatus('draft').validateSync()).toBeUndefined();
    expect(withStatus('draft').toObject().changeSummary).toEqual({
      text: 'x',
      source: 'llm',
      status: 'draft',
      model: 'fake-aux',
    });
    expect(withStatus('x').validateSync()?.errors).toHaveProperty([
      'changeSummary.status',
    ]);
  });

  it('keeps the suggested outcomes, and defaults them to an empty list', () => {
    const suggestedOutcomes = [{ code: 'CĐR1', description: 'Phân rã hàm' }];
    const stored = (ingestSummary: object) =>
      new DocumentM({ ...legacyDocument(), ingestSummary }).toObject()
        .ingestSummary.suggestedOutcomes;
    expect(stored({ unitCount: 1, suggestedOutcomes })).toEqual(
      suggestedOutcomes,
    );
    expect(stored({ unitCount: 1 })).toEqual([]);
  });

  it('keeps a warning count of null', () => {
    const doc = new DocumentM({
      ...legacyDocument(),
      ingestWarnings: [{ code: 'no_headings', count: null }],
    });
    expect(doc.validateSync()).toBeUndefined();
    expect(doc.toObject().ingestWarnings[0].count).toBeNull();
  });
});

describe('Message schema', () => {
  it('accepts a legacy message without status', () => {
    expect(new MessageM(legacyMessage()).validateSync()).toBeUndefined();
  });

  it('accepts status answered and rejects ok', () => {
    expect(
      new MessageM({ ...legacyMessage(), status: 'answered' }).validateSync(),
    ).toBeUndefined();
    expect(
      new MessageM({ ...legacyMessage(), status: 'ok' }).validateSync()?.errors
        .status,
    ).toBeDefined();
  });

  const citation = (extra: object) => ({
    documentId: oid(),
    version: 1,
    ref: 's7',
    page: 2,
    section: '3.1',
    quote: 'câu trích',
    kind: 'spec',
    ...extra,
  });

  it('accepts a faq citation', () => {
    const doc = new MessageM({
      ...legacyMessage(),
      citations: [citation({ kind: 'faq', sectionNo: null })],
    });
    expect(doc.validateSync()).toBeUndefined();
  });

  it('keeps sectionNo "3.1" through toObject and accepts null', () => {
    const doc = new MessageM({
      ...legacyMessage(),
      citations: [citation({ sectionNo: '3.1' })],
    });
    expect(doc.toObject().citations[0].sectionNo).toBe('3.1');
    const nullDoc = new MessageM({
      ...legacyMessage(),
      citations: [citation({ sectionNo: null })],
    });
    expect(nullDoc.validateSync()).toBeUndefined();
  });

  it('keeps codeBlocksReviewed only when given', () => {
    const checksOf = (checks: object) =>
      new MessageM({ ...legacyMessage(), checks }).toObject().checks;
    const base = { citationsDropped: 0, codeBlocksReplaced: 0 };
    expect(
      checksOf({ ...base, codeBlocksReviewed: 1 }).codeBlocksReviewed,
    ).toBe(1);
    expect(checksOf(base)).not.toHaveProperty('codeBlocksReviewed');
  });

  it('keeps the FAQ counts only when given', () => {
    const checksOf = (checks: object) =>
      new MessageM({ ...legacyMessage(), checks }).toObject().checks;
    const base = { citationsDropped: 0, codeBlocksReplaced: 0 };
    expect(checksOf({ ...base, faqUnits: 1 }).faqUnits).toBe(1);
    expect(checksOf(base)).toEqual(base);
  });

  it('accepts feedback correct or wrong only', () => {
    const withFeedback = (rating: string) =>
      new MessageM({
        ...legacyMessage(),
        feedback: { rating, updatedAt: new Date() },
      });
    expect(new MessageM(legacyMessage()).toObject()).not.toHaveProperty(
      'feedback',
    );
    expect(withFeedback('up').validateSync()?.errors).toHaveProperty([
      'feedback.rating',
    ]);
    const wrong = withFeedback('wrong');
    expect(wrong.validateSync()).toBeUndefined();
    expect(wrong.toObject().feedback.reason).toBeNull();
  });
});

describe('Escalation schema', () => {
  const valid = () => ({
    assignmentId: oid(),
    messageId: oid(),
    sessionId: oid(),
    question: 'Có được phúc khảo không?',
    botAnswer: 'Đề không quy định.',
    botStatus: 'not_in_spec',
    reason: 'not_in_spec',
  });

  it('requires messageId and defaults status to open', () => {
    const doc = new EscalationM(valid());
    expect(doc.validateSync()).toBeUndefined();
    expect(doc.status).toBe('open');
    expect(
      new EscalationM({ ...valid(), messageId: undefined }).validateSync()
        ?.errors.messageId,
    ).toBeDefined();
  });

  it('rejects an unknown reason', () => {
    const doc = new EscalationM({ ...valid(), reason: 'x' });
    expect(doc.validateSync()?.errors.reason).toBeDefined();
  });

  it('leaves the resolution fields absent until they are written', () => {
    const plain = new EscalationM(valid()).toObject();
    for (const field of ['resolution', 'faqEntryId', 'settledAt']) {
      expect(plain).not.toHaveProperty(field);
    }
  });

  it('allows one escalation per message', () => {
    expect(EscalationSchema.indexes()).toContainEqual([
      { messageId: 1 },
      expect.objectContaining({ unique: true }),
    ]);
  });
});

describe('FaqEntry schema', () => {
  const valid = () => ({
    assignmentId: oid(),
    seq: 1,
    question: 'Có được phúc khảo không?',
    answer: 'Có.',
    appliesFromVersion: 1,
    authorId: oid(),
  });

  it('rejects seq below 1', () => {
    const doc = new FaqEntryM({ ...valid(), seq: 0 });
    expect(doc.validateSync()?.errors.seq).toBeDefined();
  });

  it('defaults to published and queued, other fields absent', () => {
    const doc = new FaqEntryM(valid());
    expect(doc.validateSync()).toBeUndefined();
    const plain = doc.toObject();
    expect(plain).toMatchObject({
      status: 'published',
      ingestStatus: 'queued',
    });
    for (const field of [
      'revisionOf',
      'sourceEscalationId',
      'ingestJobId',
      'ingestError',
      'retiredAt',
      'removedAt',
      'replacement',
      'replacedBy',
    ]) {
      expect(plain).not.toHaveProperty(field);
    }
  });

  // Mongoose đếm maxlength theo UTF-16, nên schema không đặt giới hạn (C14).
  it('accepts a question of 2000 emoji', () => {
    const doc = new FaqEntryM({ ...valid(), question: '😀'.repeat(2000) });
    expect(doc.validateSync()).toBeUndefined();
  });

  it('allows one entry per escalation and per revised entry', () => {
    for (const field of ['sourceEscalationId', 'revisionOf']) {
      expect(FaqEntrySchema.indexes()).toContainEqual([
        { [field]: 1 },
        expect.objectContaining({
          unique: true,
          partialFilterExpression: { [field]: { $exists: true } },
        }),
      ]);
    }
    expect(FaqEntrySchema.indexes()).toContainEqual([
      { assignmentId: 1, seq: 1 },
      expect.objectContaining({ unique: true }),
    ]);
  });
});

describe('Notification schema', () => {
  const valid = () => ({
    userId: oid(),
    kind: 'spec_updated',
    assignmentId: oid(),
    subjectId: oid(),
    payload: { version: 2 },
  });

  it('rejects an unknown kind', () => {
    expect(new NotificationM(valid()).validateSync()).toBeUndefined();
    const doc = new NotificationM({ ...valid(), kind: 'x' });
    expect(doc.validateSync()?.errors.kind).toBeDefined();
  });

  it('allows one notification per user, kind and subject', () => {
    expect(NotificationSchema.indexes()).toContainEqual([
      { userId: 1, kind: 1, subjectId: 1 },
      expect.objectContaining({ unique: true }),
    ]);
  });

  it('finds the notices that carry a FAQ entry through a sparse index', () => {
    expect(NotificationSchema.indexes()).toContainEqual([
      { 'payload.faq.id': 1 },
      expect.objectContaining({ sparse: true }),
    ]);
  });
});

// Khoá so theo JSON để giữ thứ tự: index ghép phụ thuộc thứ tự khoá.
const indexKeys = (schema: mongoose.Schema) =>
  schema.indexes().map(([fields]) => JSON.stringify(fields));

describe('chat indexes', () => {
  it('indexes messages by session in the order history and get-messages sort', () => {
    expect(indexKeys(MessageSchema)).toContain(
      JSON.stringify({ sessionId: 1, createdAt: -1, _id: -1 }),
    );
  });

  it('indexes sessions by assignment', () => {
    expect(indexKeys(ChatSessionSchema)).toContain(
      JSON.stringify({ assignmentId: 1 }),
    );
  });

  it('indexes sessions by user, newest first', () => {
    expect(indexKeys(ChatSessionSchema)).toContain(
      JSON.stringify({ userId: 1, createdAt: -1 }),
    );
  });
});
