import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { User, UserSchema } from 'src/model/schemas/user.schema';
import { ConsentService } from './consent.service';
import { LlmConsentGuard } from './llm-consent.guard';
import { MeController } from './me.controller';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: User.name, schema: UserSchema }]),
  ],
  controllers: [MeController],
  providers: [ConsentService, LlmConsentGuard],
  exports: [ConsentService, LlmConsentGuard],
})
export class MeModule {}
