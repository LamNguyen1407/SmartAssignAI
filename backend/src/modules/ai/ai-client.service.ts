import { HttpService } from '@nestjs/axios';
import { Inject, Injectable } from '@nestjs/common';
import { isAxiosError } from 'axios';
import { AI_SERVICE_CONFIG, AiServiceConfig } from 'src/config/ai-service';
import { IngestionRequest, JobView } from './ai-contract';

const QUERY_BATCH_SIZE = 100;
const SAFE_CODE = /^[a-z][a-z0-9_]{0,63}$/;

// ai-api từ chối payload (400/422): tài liệu hay yêu cầu có lỗi, gửi lại vô ích.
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
    body: IngestionRequest,
    requestId: string,
  ): Promise<{ jobId: string }> {
    const data = await this.request<{ jobId?: unknown }>(
      'post',
      '/v1/ingestions',
      requestId,
      body,
    );
    if (typeof data?.jobId !== 'string') {
      throw new AiServiceUnavailableError('unavailable');
    }
    return { jobId: data.jobId };
  }

  async queryJobs(ids: string[], requestId: string): Promise<JobView[]> {
    const jobs: JobView[] = [];
    for (let i = 0; i < ids.length; i += QUERY_BATCH_SIZE) {
      const batch = ids.slice(i, i + QUERY_BATCH_SIZE);
      const data = await this.request<{ jobs?: JobView[] }>(
        'post',
        '/v1/jobs/query',
        requestId,
        { ids: batch },
      );
      jobs.push(...(data?.jobs ?? []));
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

  private async request<T>(
    method: 'post' | 'delete',
    path: string,
    requestId: string,
    data?: unknown,
  ): Promise<T> {
    try {
      const response = await this.http.axiosRef.request<T>({
        method,
        url: `${this.config.baseUrl}${path}`,
        data,
        timeout: this.config.requestTimeoutMs,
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
    if (status === 400 || status === 422) {
      const code = (error.response?.data as { code?: unknown } | undefined)
        ?.code;
      return new AiServiceRejectedError(
        status,
        typeof code === 'string' && SAFE_CODE.test(code) ? code : 'unknown',
      );
    }
    if (status === 401 || status === 403 || status === 404) {
      return new AiServiceUnavailableError('misconfigured', { status });
    }
    return new AiServiceUnavailableError('unavailable', {
      status,
      axiosCode: error.code,
    });
  }
}
