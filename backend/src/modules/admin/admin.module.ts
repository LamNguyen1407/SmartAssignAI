import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { AdminJobsController } from './admin-jobs.controller';

@Module({
  imports: [AiModule],
  controllers: [AdminJobsController],
})
export class AdminModule {}
