import { expect, test, type APIRequestContext } from '@playwright/test';
import {
  API_URL,
  MONGODB_URI,
  apiAs,
  expectOk,
  savedCookies,
  seedCourse,
  seedOpenAssignment,
  seedUser,
} from '../support/seed';
import { readFinal } from '../support/sse';

// Tiêu chí xong của M3 (spec mục 17): hỏi → chuyển → giảng viên trả lời → bot trích dẫn FAQ.
// Rồi rút mục FAQ: phiên mới không còn được trả lời bằng nó.
// SAMPLE-026 (ai/evaluation/datasets/sample-v0.jsonl:26): đề mẫu không quy định việc phúc khảo.
const QUESTION = 'Nếu không đồng ý với điểm chấm tự động thì mình có được phúc khảo không?';
// `faq.answer` của ai/contracts/v1/examples/faq-ingestion-request.json (F13).
const FAQ_ANSWER =
  'Có. Gửi yêu cầu phúc khảo trên hệ thống trong vòng 3 ngày kể từ khi công bố điểm; giảng viên chấm lại bằng tay.';

async function openSession(api: APIRequestContext, assignmentId: string): Promise<string> {
  const created = await api.post('/chat/sessions', { data: { assignmentId } });
  await expectOk(created, 'POST /chat/sessions');
  return (await created.json()).data._id;
}

async function ask(api: APIRequestContext, sessionId: string) {
  const res = await api.post(`/chat/sessions/${sessionId}/messages/stream`, {
    data: { question: QUESTION },
  });
  await expectOk(res, 'POST /chat/sessions/:id/messages/stream');
  return readFinal(res);
}

test('a question the spec does not settle comes back answered from the lecturer FAQ', async () => {
  test.setTimeout(300_000);
  const { courseId } = await seedCourse(MONGODB_URI);
  const { assignmentId } = await seedOpenAssignment(API_URL, savedCookies('lecture'), courseId);
  const { cookies } = await seedUser(API_URL, MONGODB_URI, 'student');
  const student = await apiAs(API_URL, cookies);
  const next = await seedUser(API_URL, MONGODB_URI, 'student');
  const nextStudent = await apiAs(API_URL, next.cookies);
  const lecturer = await apiAs(API_URL, savedCookies('lecture'));
  try {
    await expectOk(await student.post('/me/llm-consent'), 'POST /me/llm-consent');
    const sessionId = await openSession(student, assignmentId);

    const first = await ask(student, sessionId);
    if (first.status === 'answered') {
      throw new Error('ai-api chưa chạy với FAKE_LLM_MIN_COVERAGE=0.6');
    }
    expect(first.status).toBe('not_in_spec');
    expect(first.citations).toEqual([]);

    const escalated = await student.post(`/messages/${first.messageId}/escalate`);
    expect(escalated.status()).toBe(201);
    expect((await escalated.json()).status).toBe('open');

    const queue = await lecturer.get('/escalations', { params: { assignmentId } });
    await expectOk(queue, 'GET /escalations');
    const escalations = await queue.json();
    expect(escalations).toHaveLength(1);
    expect(escalations[0]).toMatchObject({ status: 'open', question: QUESTION });
    // Câu chuyển không cho giảng viên biết ai hỏi (spec mục 10).
    for (const key of ['userId', 'sessionId', 'messageId']) {
      expect(escalations[0]).not.toHaveProperty(key);
    }

    const answered = await lecturer.post(`/escalations/${escalations[0].id}/answer`, {
      data: { answer: FAQ_ANSWER },
    });
    expect(answered.status()).toBe(201);
    const { faq } = await answered.json();
    expect(faq).toMatchObject({ ref: 'f1', appliesFromVersion: 1 });
    await expect
      .poll(
        async () => {
          const res = await lecturer.get(`/faq/${faq.id}`);
          await expectOk(res, 'GET /faq/:id');
          return (await res.json()).ingestStatus;
        },
        { timeout: 120_000, intervals: [1_000] },
      )
      .toBe('ready');

    const unread = await student.get('/notifications', { params: { unread: 'true' } });
    await expectOk(unread, 'GET /notifications');
    const notifications = await unread.json();
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      kind: 'escalation_resolved',
      payload: { sessionId, faq: { answer: FAQ_ANSWER } },
    });

    const second = await ask(student, sessionId);
    expect(second.status).toBe('answered');
    expect(second.citations).toContainEqual(
      expect.objectContaining({
        kind: 'faq',
        ref: 'f1',
        documentId: faq.id,
        version: 1,
        page: null,
        sectionNo: null,
      }),
    );
    expect(second.checks.faqUnits).toBe(1);

    const feedback = await student.post(`/messages/${second.messageId}/feedback`, {
      data: { rating: 'correct' },
    });
    expect(feedback.status()).toBe(200);
    expect((await feedback.json()).feedback.rating).toBe('correct');

    const report = await lecturer.get(`/assignments/${assignmentId}/reports/questions`);
    await expectOk(report, 'GET /assignments/:id/reports/questions');
    const body = await report.json();
    expect(body.totals).toMatchObject({ questions: 2, escalations: 1, answeredByFaq: 1 });
    expect(body.unsectioned).toMatchObject({ questions: 2, escalations: 1 });
    // Thống kê chỉ có số đếm, không chép câu hỏi.
    expect(JSON.stringify(body)).not.toContain(QUESTION);

    // Sinh viên khác, phiên mới: được trả lời bằng FAQ khi mục còn dùng, không còn sau khi rút.
    await expectOk(await nextStudent.post('/me/llm-consent'), 'POST /me/llm-consent');
    const beforeRetire = await ask(nextStudent, await openSession(nextStudent, assignmentId));
    expect(beforeRetire.status).toBe('answered');
    expect(beforeRetire.citations).toContainEqual(
      expect.objectContaining({ kind: 'faq', ref: 'f1', documentId: faq.id }),
    );

    const retired = await lecturer.post(`/faq/${faq.id}/retire`);
    expect(retired.status()).toBe(200);
    expect(await retired.json()).toMatchObject({ status: 'retired', removalPending: false });

    const afterRetire = await ask(nextStudent, await openSession(nextStudent, assignmentId));
    expect(afterRetire.status).toBe('not_in_spec');
    expect(afterRetire.citations).toEqual([]);
    expect(afterRetire.checks.faqUnits).toBe(0);
  } finally {
    await student.dispose();
    await nextStudent.dispose();
    await lecturer.dispose();
  }
});
