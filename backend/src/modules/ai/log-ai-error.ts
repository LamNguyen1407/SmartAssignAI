import { Logger } from '@nestjs/common';
import {
  AiServiceRejectedError,
  AiServiceUnavailableError,
} from './ai-client.service';

// Log một dòng cho lỗi đã phân loại của ai-api, không bao giờ token hay lỗi axios; lỗi lạ ném tiếp.
export function logAiError(
  logger: Logger,
  error: unknown,
  context: string,
): void {
  if (error instanceof AiServiceUnavailableError) {
    const line = `ai-api reason=${error.reason} status=${error.status ?? '-'} ${context}`;
    if (error.reason === 'misconfigured') logger.error(line);
    else logger.warn(line);
  } else if (error instanceof AiServiceRejectedError) {
    logger.warn(
      `ai-api rejected status=${error.status} code=${error.code} ${context}`,
    );
  } else {
    throw error;
  }
}
