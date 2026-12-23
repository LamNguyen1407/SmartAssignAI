import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import axiosClient from "@/config/axios.config";
import type { FaqView } from "@/interface/lecturerLoop.interface";
import { escalationKeys, escalationsQueryOptions } from "./escalation.keys";
import {
  answerEscalation,
  closeEscalation,
  fetchEscalations,
  linkEscalation,
} from "./escalation.service";
import { faqKeys, faqPollInterval } from "./faq.keys";
import { createFaq, fetchFaq, retireFaq, reviseFaq } from "./faq.service";
import { escalateMessage, fetchSessionEscalations, sendFeedback } from "./message.service";
import { notificationKeys, notificationsQueryOptions } from "./notification.keys";
import { fetchNotifications, markNotificationRead } from "./notification.service";
import { reportKeys } from "./report.keys";
import { fetchQuestionReport } from "./report.service";

const BODY = { marker: "payload" };
const get = vi.spyOn(axiosClient, "get");
const post = vi.spyOn(axiosClient, "post");

beforeEach(() => {
  get.mockResolvedValue({ data: BODY } as never);
  post.mockResolvedValue({ data: BODY } as never);
});
afterEach(() => vi.clearAllMocks());

describe("message.service (K21)", () => {
  it("sendFeedback posts the rating and the reason", async () => {
    await expect(sendFeedback("m1", { rating: "wrong", reason: "sai số" })).resolves.toEqual(BODY);
    expect(post).toHaveBeenCalledWith("/messages/m1/feedback", { rating: "wrong", reason: "sai số" });
  });

  it("escalateMessage posts an empty body", async () => {
    await expect(escalateMessage("m1")).resolves.toEqual(BODY);
    expect(post).toHaveBeenCalledWith("/messages/m1/escalate", {});
  });

  it("fetchSessionEscalations reads the session route", async () => {
    await expect(fetchSessionEscalations("s1")).resolves.toEqual(BODY);
    expect(get).toHaveBeenCalledWith("/chat/sessions/s1/escalations");
  });
});

describe("notification.service (K21)", () => {
  it("fetchNotifications passes the unread filter", async () => {
    await expect(fetchNotifications(true)).resolves.toEqual(BODY);
    expect(get).toHaveBeenCalledWith("/notifications", { params: { unread: true } });
  });

  it("markNotificationRead posts to the read route", async () => {
    await expect(markNotificationRead("n1")).resolves.toBeUndefined();
    expect(post).toHaveBeenCalledWith("/notifications/n1/read");
  });
});

describe("escalation.service (K21)", () => {
  it("fetchEscalations passes the filters through", async () => {
    await expect(fetchEscalations({ status: "open" })).resolves.toEqual(BODY);
    expect(get).toHaveBeenCalledWith("/escalations", { params: { status: "open" } });
  });

  it("answer, link and close use their own routes", async () => {
    const body = { question: "q", answer: "a", appliesFromVersion: 2 };
    await expect(answerEscalation("e1", body)).resolves.toEqual(BODY);
    expect(post).toHaveBeenLastCalledWith("/escalations/e1/answer", body);
    await expect(linkEscalation("e1", "f1")).resolves.toEqual(BODY);
    expect(post).toHaveBeenLastCalledWith("/escalations/e1/link", { faqEntryId: "f1" });
    await expect(closeEscalation("e1", "đã trả lời trên lớp")).resolves.toEqual(BODY);
    expect(post).toHaveBeenLastCalledWith("/escalations/e1/close", { note: "đã trả lời trên lớp" });
  });
});

describe("faq.service (K21)", () => {
  it("fetchFaq passes the assignment and the status", async () => {
    await expect(fetchFaq("a1", "published")).resolves.toEqual(BODY);
    expect(get).toHaveBeenCalledWith("/faq", {
      params: { assignmentId: "a1", status: "published" },
    });
  });

  it("create, revise and retire use their own routes", async () => {
    const create = { assignmentId: "a1", question: "q", answer: "a" };
    await expect(createFaq(create)).resolves.toEqual(BODY);
    expect(post).toHaveBeenLastCalledWith("/faq", create);
    const revise = { question: "q", answer: "a", acknowledgePersonalData: true as const };
    await expect(reviseFaq("f1", revise)).resolves.toEqual(BODY);
    expect(post).toHaveBeenLastCalledWith("/faq/f1/revise", revise);
    await expect(retireFaq("f1")).resolves.toEqual(BODY);
    expect(post).toHaveBeenLastCalledWith("/faq/f1/retire");
  });
});

describe("report.service (K21)", () => {
  it("fetchQuestionReport reads the report route", async () => {
    await expect(fetchQuestionReport("a1")).resolves.toEqual(BODY);
    expect(get).toHaveBeenCalledWith("/assignments/a1/reports/questions");
  });
});

describe("polling (E4)", () => {
  const ready: FaqView = {
    id: "f1",
    assignmentId: "a1",
    seq: 1,
    ref: "f1",
    question: "q",
    answer: "a",
    appliesFromVersion: 1,
    status: "published",
    ingestStatus: "ready",
    ingestError: null,
    revisionOf: null,
    sourceEscalationId: null,
    removalPending: false,
    createdAt: "2026-12-11T00:00:00.000Z",
    updatedAt: "2026-12-11T00:00:00.000Z",
  };

  it("polls the FAQ while an entry is being ingested or removed", () => {
    expect(faqPollInterval([ready, { ...ready, ingestStatus: "queued" }])).toBe(3000);
    expect(faqPollInterval([{ ...ready, ingestStatus: "running" }])).toBe(3000);
    expect(faqPollInterval([{ ...ready, status: "retired", removalPending: true }])).toBe(3000);
  });

  it("stops polling the FAQ when nothing is in flight", () => {
    expect(faqPollInterval([ready, { ...ready, ingestStatus: "failed" }])).toBe(false);
    expect(faqPollInterval([{ ...ready, status: "retired" }])).toBe(false);
    // Retired before its ingestion ended: the backend never moves ingestStatus on.
    expect(faqPollInterval([{ ...ready, status: "retired", ingestStatus: "queued" }])).toBe(false);
    expect(faqPollInterval([{ ...ready, status: "retired", ingestStatus: "running" }])).toBe(false);
    expect(faqPollInterval(undefined)).toBe(false);
  });

  it("polls notifications and open escalations every minute, in the foreground only", () => {
    expect(notificationsQueryOptions(true)).toMatchObject({
      refetchInterval: 60_000,
      refetchIntervalInBackground: false,
    });
    expect(escalationsQueryOptions({ status: "open" })).toMatchObject({
      refetchInterval: 60_000,
      refetchIntervalInBackground: false,
    });
    expect(escalationsQueryOptions({ status: "answered" }).refetchInterval).toBe(false);
  });
});

describe("query keys", () => {
  it("are equal for equal arguments and differ for different ones", () => {
    expect(escalationKeys.list({ status: "open" })).toEqual(escalationKeys.list({ status: "open" }));
    expect(escalationKeys.list({ status: "open" })).not.toEqual(escalationKeys.list({}));
    expect(escalationKeys.session("s1")).toEqual(escalationKeys.session("s1"));
    expect(notificationKeys.list(true)).toEqual(notificationKeys.list(true));
    expect(notificationKeys.list(true)).not.toEqual(notificationKeys.list(false));
    expect(faqKeys.list("a1")).toEqual(faqKeys.list("a1"));
    expect(faqKeys.list("a1")).not.toEqual(faqKeys.list("a1", "published"));
    expect(reportKeys.questions("a1")).toEqual(reportKeys.questions("a1"));
  });

  it("escalationKeys.all is the prefix of the list and session keys", () => {
    expect(escalationKeys.all).toEqual(["escalations"]);
    expect(escalationKeys.list({})[0]).toBe("escalations");
    expect(escalationKeys.session("s1")[0]).toBe("escalations");
  });
});
