import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  PendingErasure,
  PendingErasureSchema,
} from 'src/model/schemas/pendingErasure.schema';
import { User, UserSchema } from 'src/model/schemas/user.schema';
import { AiModule } from '../ai/ai.module';
import { AiErasureService } from './ai-erasure.service';
import { ConsentService } from './consent.service';
import { LlmConsentGuard } from './llm-consent.guard';
import { MeController } from './me.controller';

@Module({
  imports: [
    AiModule,
    MongooseModule.forFeature([
      { name: PendingErasure.name, schema: PendingErasureSchema },
      { name: User.name, schema: UserSchema },
    ]),
  ],
  controllers: [MeController],
  providers: [AiErasureService, ConsentService, LlmConsentGuard],
  exports: [ConsentService, LlmConsentGuard],
})
export class MeModule {}
