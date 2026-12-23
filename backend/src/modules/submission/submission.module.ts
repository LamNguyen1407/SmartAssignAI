import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  resolveSelfCheckConfig,
  SELF_CHECK_CONFIG,
} from 'src/config/self-check';
import {
  SelfCheckQuota,
  SelfCheckQuotaSchema,
} from 'src/model/schemas/selfCheckQuota.schema';
import {
  SELF_CHECK_CLOCK,
  SelfCheckQuotaService,
} from './self-check-quota.service';
import { SelfCheckController } from './self-check.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: SelfCheckQuota.name, schema: SelfCheckQuotaSchema },
    ]),
  ],
  controllers: [SelfCheckController],
  providers: [
    { provide: SELF_CHECK_CONFIG, useFactory: () => resolveSelfCheckConfig() },
    { provide: SELF_CHECK_CLOCK, useValue: () => new Date() },
    SelfCheckQuotaService,
  ],
})
export class SubmissionModule {}
