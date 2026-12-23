import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { MongooseModule } from '@nestjs/mongoose';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthModule } from './modules/auth/auth.module';
import { ChatModule } from './modules/chat/chat.module';
import { EmailService } from './modules/email/email.service';
import { CourseModule } from './modules/course/course.module';
import { FileModule } from './modules/file/file.module';
import { UserModule } from './modules/user/user.module';
import { AssignmentModule } from './modules/assignment/assignment.module';
import { MeModule } from './modules/me/me.module';
import { CheckConfigModule } from './modules/check-config/check-config.module';
import { SubmissionModule } from './modules/submission/submission.module';
import { AdminModule } from './modules/admin/admin.module';
import { CriterionModule } from './modules/criterion/criterion.module';
import { AssessmentModule } from './modules/assessment/assessment.module';
import { BulkModule } from './modules/bulk/bulk.module';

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
    AuthModule,
    ChatModule,
    CourseModule,
    FileModule,
    UserModule,
    AssignmentModule,
    MeModule,
    CheckConfigModule,
    SubmissionModule,
    AdminModule,
    CriterionModule,
    AssessmentModule,
    BulkModule,
  ],
  controllers: [AppController],
  providers: [AppService, EmailService],
})
export class AppModule {}
