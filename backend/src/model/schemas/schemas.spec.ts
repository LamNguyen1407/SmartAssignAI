import mongoose from 'mongoose';
import { AssignmentSchema } from './assignment.schema';
import { ChatSessionSchema } from './chatSession.schema';
import { DocumentFileSchema } from './document.schema';
import { MessageSchema } from './message.schema';

const oid = () => new mongoose.Types.ObjectId();

// validateSync không cần kết nối Mongo.
const AssignmentM = mongoose.model('T_Assignment', AssignmentSchema);
const DocumentM = mongoose.model('T_DocumentFile', DocumentFileSchema);
const MessageM = mongoose.model('T_Message', MessageSchema);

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

  it('defaults status to draft and specVersionSeq to 0', () => {
    const doc = new AssignmentM(valid());
    expect(doc.validateSync()).toBeUndefined();
    expect(doc.status).toBe('draft');
    expect(doc.specVersionSeq).toBe(0);
  });

  it('rejects an unknown status', () => {
    const doc = new AssignmentM({ ...valid(), status: 'x' });
    expect(doc.validateSync()?.errors.status).toBeDefined();
  });

  it('rejects index below 1', () => {
    const doc = new AssignmentM({ ...valid(), index: 0 });
    expect(doc.validateSync()?.errors.index).toBeDefined();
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

  it('indexes sessions by user, newest first', () => {
    expect(indexKeys(ChatSessionSchema)).toContain(
      JSON.stringify({ userId: 1, createdAt: -1 }),
    );
  });
});
