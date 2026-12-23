import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Assignment,
  AssignmentSchema,
} from 'src/model/schemas/assignment.schema';
import {
  Escalation,
  EscalationSchema,
} from 'src/model/schemas/escalation.schema';
import { FaqEntry, FaqEntrySchema } from 'src/model/schemas/faqEntry.schema';
import { AssignmentModule } from '../assignment/assignment.module';
import { FaqModule } from '../faq/faq.module';
import { MeModule } from '../me/me.module';
import { NotificationModule } from '../notification/notification.module';
import { EscalationController } from './escalation.controller';
import { EscalationService } from './escalation.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Escalation.name, schema: EscalationSchema },
      { name: Assignment.name, schema: AssignmentSchema },
      { name: FaqEntry.name, schema: FaqEntrySchema },
    ]),
    AssignmentModule,
    FaqModule,
    MeModule,
    NotificationModule,
  ],
  controllers: [EscalationController],
  providers: [EscalationService],
})
export class EscalationModule {}
