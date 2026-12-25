import { HttpService } from '@nestjs/axios';
import { Inject, Injectable } from '@nestjs/common';
import { isAxiosError } from 'axios';
import { Readable } from 'stream';
import { AI_SERVICE_CONFIG, AiServiceConfig } from 'src/config/ai-service';
import {
  AnswerEvent,
  AnswerRequest,
  AnyIngestionRequest,
  AssessmentJobView,
  AssessmentRequest,
  FeedbackRequest,
  ImprovementDraftRequest,
  ImprovementDraftResponse,
  JobStatsView,
  JobView,
  ReembedRequest,
  ReembedResponse,
} from './ai-contract';
import { SseParser } from './sse-parser';

const QUERY_BATCH_SIZE = 100;
const SAFE_CODE = /^[a-z][a-z0-9_]{0,63}$/;
const ERROR_BODY_MAX_BYTES = 4096;
const ANSWER_EVENTS = new Set(['step', 'delta', 'final', 'memory', 'error']);

// Dòng sự kiện của câu trả lời; `abort()` huỷ request lên ai-api.
export interface AnswerStream extends AsyncIterable<AnswerEvent> {
  abort(): void;
}

// ai-api từ chối payload (400/413/422): tài liệu hay yêu cầu có lỗi, gửi lại vô ích.
export class AiServiceRejectedError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(`ai-api từ chối yêu cầu (${status} ${code})`);
    this.name = 'AiServiceRejectedError';
    this.status = status;
    this.code = code;
  }
}

// ai-api không dùng được: `misconfigured` (401/403/404: sai token hoặc URL) hay `unavailable`.
export class AiServiceUnavailableError extends Error {
  readonly reason: 'unavailable' | 'misconfigured';
  readonly status?: number;
  readonly axiosCode?: string;
  constructor(
    reason: 'unavailable' | 'misconfigured',
    detail: { status?: number; axiosCode?: string } = {},
  ) {
    super(
      `ai-api không dùng được (reason=${reason}` +
        (detail.status !== undefined ? ` status=${detail.status}` : '') +
        (detail.axiosCode ? ` axiosCode=${detail.axiosCode}` : '') +
        ')',
    );
    this.name = 'AiServiceUnavailableError';
    this.reason = reason;
    if (detail.status !== undefined) this.status = detail.status;
    if (detail.axiosCode) this.axiosCode = detail.axiosCode;
  }
}

// Client duy nhất tới ai-api. Lỗi axios mang Authorization và body nên không
// bao giờ được ném hay log nguyên: chỉ chép status, code, axiosCode.
@Injectable()
export class AiClientService {
  constructor(
    private readonly http: HttpService,
    @Inject(AI_SERVICE_CONFIG) private readonly config: AiServiceConfig,
  ) {}

  async createIngestion(
    body: AnyIngestionRequest,
    requestId: string,
  ): Promise<{ jobId: string }> {
    return this.createJob('/v1/ingestions', body, requestId);
  }

  // Gọi lại cùng submissionId trả cùng job (C5), nên gửi lại an toàn.
  async createAssessment(
    body: AssessmentRequest,
    requestId: string,
  ): Promise<{ jobId: string }> {
    return this.createJob('/v1/assessments', body, requestId);
  }

  async queryJobs(ids: string[], requestId: string): Promise<JobView[]> {
    return this.queryJobBatches<JobView>(ids, requestId);
  }

  async queryAssessmentJobs(
    ids: string[],
    requestId: string,
  ): Promise<AssessmentJobView[]> {
    return this.queryJobBatches<AssessmentJobView>(ids, requestId);
  }

  async jobStats(requestId: string): Promise<JobStatsView> {
    const data = await this.request<JobStatsView>(
      'get',
      '/v1/job-stats',
      requestId,
    );
    if (!Array.isArray(data?.counts)) {
      throw new AiServiceUnavailableError('unavailable');
    }
    return data;
  }

  private async createJob(
    path: string,
    body: AnyIngestionRequest | AssessmentRequest,
    requestId: string,
  ): Promise<{ jobId: string }> {
    const data = await this.request<{ jobId?: unknown }>(
      'post',
      path,
      requestId,
      body,
    );
    if (typeof data?.jobId !== 'string') {
      throw new AiServiceUnavailableError('unavailable');
    }
    return { jobId: data.jobId };
  }

  private async queryJobBatches<T>(
    ids: string[],
    requestId: string,
  ): Promise<T[]> {
    const jobs: T[] = [];
    for (let i = 0; i < ids.length; i += QUERY_BATCH_SIZE) {
      const batch = ids.slice(i, i + QUERY_BATCH_SIZE);
      const data = await this.request<{ jobs?: T[] }>(
        'post',
        '/v1/jobs/query',
        requestId,
        { ids: batch },
      );
      // Thiếu `jobs` không có nghĩa là các job đã mất.
      if (!Array.isArray(data?.jobs)) {
        throw new AiServiceUnavailableError('unavailable');
      }
      jobs.push(...data.jobs);
    }
    return jobs;
  }

  async deleteDocument(documentId: string, requestId: string): Promise<void> {
    await this.request(
      'delete',
      `/v1/documents/${encodeURIComponent(documentId)}`,
      requestId,
    );
  }

  // Đồng bộ và chờ nhà cung cấp embedding nên dùng hạn chờ dài. Gọi lại an toàn: ai-api chỉ
  // nhúng phần còn cũ.
  async reembedDocument(
    documentId: string,
    body: ReembedRequest,
    requestId: string,
  ): Promise<ReembedResponse> {
    const data = await this.request<ReembedResponse>(
      'post',
      `/v1/documents/${encodeURIComponent(documentId)}/reembed`,
      requestId,
      body,
      this.config.draftTimeoutMs,
    );
    const { chunks, stale, updated, remaining } = data ?? {};
    const counts = { chunks, stale, updated, remaining };
    if (!Object.values(counts).every(Number.isInteger)) {
      throw new AiServiceUnavailableError('unavailable');
    }
    return counts;
  }

  // Xoá mọi job đánh giá của bài cùng code, log và kết quả (C18); gọi lại an toàn.
  async deleteAssessment(
    submissionId: string,
    requestId: string,
  ): Promise<void> {
    await this.request(
      'delete',
      `/v1/assessments/${encodeURIComponent(submissionId)}`,
      requestId,
    );
  }

  // `scored: false` khi ai-api không bật Langfuse.
  async sendFeedback(
    body: FeedbackRequest,
    requestId: string,
  ): Promise<{ scored: boolean }> {
    return this.request('post', '/v1/feedback', requestId, body);
  }

  // Đồng bộ và chờ LLM viết xong nên có hạn chờ riêng.
  async createImprovementDraft(
    body: ImprovementDraftRequest,
    requestId: string,
  ): Promise<ImprovementDraftResponse> {
    const data = await this.request<ImprovementDraftResponse>(
      'post',
      '/v1/reports/improvement-draft',
      requestId,
      body,
      this.config.draftTimeoutMs,
    );
    if (
      typeof data?.draft !== 'string' ||
      !data.draft ||
      typeof data.usage?.model !== 'string' ||
      typeof data.promptVersion !== 'string'
    ) {
      throw new AiServiceUnavailableError('unavailable');
    }
    return data;
  }

  // Resolve khi ai-api trả header 2xx. Timeout của axios tắt (nó là bộ đếm socket
  // rảnh, sẽ cắt câu trả lời im lặng lâu, spike backend.md B10): tự đếm hai đồng
  // hồ, tới header (`requestTimeoutMs`) và rảnh giữa các sự kiện có tên
  // (`streamIdleTimeoutMs`, F10; ping `:` không reset).
  async streamAnswer(
    body: AnswerRequest,
    requestId: string,
  ): Promise<AnswerStream> {
    const controller = new AbortController();
    const headerTimer = setTimeout(
      () => controller.abort(),
      this.config.requestTimeoutMs,
    );
    let response;
    try {
      response = await this.http.axiosRef.request<Readable>({
        method: 'post',
        url: `${this.config.baseUrl}/v1/answers/stream`,
        data: body,
        responseType: 'stream',
        signal: controller.signal,
        timeout: 0,
        validateStatus: () => true,
        headers: {
          Authorization: `Bearer ${this.config.token}`,
          'X-Request-Id': requestId,
          Accept: 'text/event-stream',
        },
      });
    } catch (error) {
      throw this.wrap(error);
    } finally {
      clearTimeout(headerTimer);
    }
    const upstream = response.data;
    if (response.status < 200 || response.status >= 300) {
      const code = await this.readErrorCode(upstream);
      throw this.classify(response.status, code);
    }
    upstream.setEncoding('utf8'); // bắt buộc trước SseParser.push (spike B5)
    return this.answerStream(upstream, controller);
  }

  private answerStream(
    upstream: Readable,
    controller: AbortController,
  ): AnswerStream {
    const idleMs = this.config.streamIdleTimeoutMs;
    const wrap = (error: unknown) => this.wrap(error);
    let aborted = false;
    let idle = false;
    return {
      abort() {
        aborted = true;
        controller.abort();
        upstream.destroy();
      },
      [Symbol.asyncIterator]: async function* () {
        const parser = new SseParser();
        let timer: NodeJS.Timeout | undefined;
        const arm = () => {
          clearTimeout(timer);
          timer = setTimeout(() => {
            idle = true;
            controller.abort();
            upstream.destroy();
          }, idleMs);
        };
        arm();
        try {
          for await (const chunk of upstream) {
            for (const frame of parser.push(chunk as string)) {
              arm(); // sự kiện có tên (kể cả tên lạ) mới reset đồng hồ
              if (!ANSWER_EVENTS.has(frame.event)) continue;
              let data: unknown;
              try {
                data = JSON.parse(frame.data);
              } catch {
                data = undefined;
              }
              if (data === null || typeof data !== 'object') {
                throw new AiServiceUnavailableError('unavailable', {
                  axiosCode: 'bad_event',
                });
              }
              // Thời gian bên nhận xử lý không tính vào đồng hồ rảnh.
              clearTimeout(timer);
              yield { event: frame.event, data } as AnswerEvent;
              arm();
            }
          }
          if (idle) {
            throw new AiServiceUnavailableError('unavailable', {
              axiosCode: 'idle_timeout',
            });
          }
        } catch (error) {
          if (aborted) return;
          if (idle) {
            throw new AiServiceUnavailableError('unavailable', {
              axiosCode: 'idle_timeout',
            });
          }
          if (error instanceof AiServiceUnavailableError) throw error;
          throw wrap(error);
        } finally {
          clearTimeout(timer);
          upstream.destroy();
        }
      },
    };
  }

  // Đọc tối đa 4 KB thân lỗi, chỉ lấy `code`; bỏ phần còn lại.
  private async readErrorCode(upstream: Readable): Promise<string | undefined> {
    let text = '';
    try {
      for await (const chunk of upstream) {
        text += chunk.toString();
        if (text.length >= ERROR_BODY_MAX_BYTES) break;
      }
    } catch {
      // thân lỗi hỏng: chỉ mất `code`
    } finally {
      upstream.destroy();
    }
    try {
      const code = (JSON.parse(text) as { code?: unknown }).code;
      return typeof code === 'string' && SAFE_CODE.test(code)
        ? code
        : undefined;
    } catch {
      return undefined;
    }
  }

  private async request<T>(
    method: 'get' | 'post' | 'delete',
    path: string,
    requestId: string,
    data?: unknown,
    timeoutMs = this.config.requestTimeoutMs,
  ): Promise<T> {
    try {
      const response = await this.http.axiosRef.request<T>({
        method,
        url: `${this.config.baseUrl}${path}`,
        data,
        timeout: timeoutMs,
        headers: {
          Authorization: `Bearer ${this.config.token}`,
          'X-Request-Id': requestId,
        },
      });
      return response.data;
    } catch (error) {
      throw this.wrap(error);
    }
  }

  private wrap(error: unknown): Error {
    if (!isAxiosError(error)) {
      return new AiServiceUnavailableError('unavailable');
    }
    const status = error.response?.status;
    const code = (error.response?.data as { code?: unknown } | undefined)?.code;
    return this.classify(
      status,
      typeof code === 'string' && SAFE_CODE.test(code) ? code : undefined,
      error.code,
    );
  }

  // E13 (M1e): 400/413/422 ai-api từ chối payload; 401/403/404 sai cấu hình; còn lại không dùng được.
  private classify(
    status: number | undefined,
    code: string | undefined,
    axiosCode?: string,
  ): Error {
    if (status === 400 || status === 413 || status === 422) {
      return new AiServiceRejectedError(status, code ?? 'unknown');
    }
    // 404 có mã này là câu trả lời thật của ai-api, không phải sai URL.
    if (status === 404 && code === 'document_not_found') {
      return new AiServiceRejectedError(status, code);
    }
    if (status === 401 || status === 403 || status === 404) {
      return new AiServiceUnavailableError('misconfigured', { status });
    }
    return new AiServiceUnavailableError('unavailable', { status, axiosCode });
  }
}
