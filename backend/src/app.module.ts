import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { MongooseModule } from '@nestjs/mongoose';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { authThrottlers, resolveAuthLimitsConfig } from './config/auth-limits';
import { chatThrottlers, resolveChatLimitsConfig } from './config/chat-limits';
import { AuthModule } from './modules/auth/auth.module';
import { ChatModule } from './modules/chat/chat.module';
import { EmailService } from './modules/email/email.service';
import { CourseModule } from './modules/course/course.module';
import { FileModule } from './modules/file/file.module';
import { UserModule } from './modules/user/user.module';
import { AssignmentModule } from './modules/assignment/assignment.module';
import { MeModule } from './modules/me/me.module';
import { MessageModule } from './modules/message/message.module';
import { EscalationModule } from './modules/escalation/escalation.module';
import { FaqModule } from './modules/faq/faq.module';
import { NotificationModule } from './modules/notification/notification.module';
import { ReportModule } from './modules/report/report.module';
import { CheckConfigModule } from './modules/check-config/check-config.module';
import { SubmissionModule } from './modules/submission/submission.module';
import { AdminModule } from './modules/admin/admin.module';
import { CriterionModule } from './modules/criterion/criterion.module';
import { AssessmentModule } from './modules/assessment/assessment.module';
import { BulkModule } from './modules/bulk/bulk.module';
import { HealthModule } from './modules/health/health.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    MongooseModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: async (configService: ConfigService) => ({
        uri: configService.get<string>('MONGODB_URI'),
      }),
    }),
    // Module toàn cục: đăng ký lần hai ở nơi khác thì hai bộ số đổi chỗ cho nhau.
    ThrottlerModule.forRootAsync({
      useFactory: () => [
        ...chatThrottlers(resolveChatLimitsConfig()),
        ...authThrottlers(resolveAuthLimitsConfig()),
      ],
    }),
    AuthModule,
    ChatModule,
    CourseModule,
    FileModule,
    UserModule,
    AssignmentModule,
    MeModule,
    // (M3)
    MessageModule,
    NotificationModule,
    FaqModule,
    EscalationModule,
    ReportModule,
    // (M4)
    CheckConfigModule,
    SubmissionModule,
    AdminModule,
    CriterionModule,
    AssessmentModule,
    BulkModule,
    // (M6)
    HealthModule,
  ],
  controllers: [AppController],
  providers: [AppService, EmailService],
})
export class AppModule {}
