import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import {
  AI_SERVICE_CONFIG,
  resolveAiServiceConfig,
} from 'src/config/ai-service';
import { AiClientService } from './ai-client.service';

@Module({
  imports: [HttpModule],
  providers: [
    { provide: AI_SERVICE_CONFIG, useFactory: () => resolveAiServiceConfig() },
    AiClientService,
  ],
  exports: [AiClientService, AI_SERVICE_CONFIG],
})
export class AiModule {}
