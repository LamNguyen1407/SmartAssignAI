import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { RequestWithId } from 'src/common/request-id.middleware';
import { ListSubmissionsQueryDto } from 'src/model/dtos/submission/listSubmissions.dto';
import { AssessmentSubmissionService } from '../assessment/assessment-submission.service';
import { AuthUser } from '../assignment/assignment-access';
import { AuthJwtGuard } from '../guards/jwt.guard';
import { MAX_SUBMISSION_FILES, SubmissionService } from './submission.service';

type AuthedRequest = RequestWithId & { user: AuthUser };

// Bài nộp tự kiểm tra (C9 của hợp đồng M4) và bài nộp đánh giá (H4 của M5).
@Controller()
export class SubmissionController {
  constructor(
    private readonly submissions: SubmissionService,
    private readonly assessments: AssessmentSubmissionService,
  ) {}

  // 201 khi tạo bài mới, 200 khi trả lại bài trùng nội dung.
  @UseGuards(AuthJwtGuard)
  @UseInterceptors(FilesInterceptor('files', MAX_SUBMISSION_FILES))
  @Post('assignments/:id/submissions')
  async submit(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body('mode') mode: unknown,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { view, reused } =
      mode === 'assessment'
        ? await this.assessments.submit(
            req.user,
            id,
            files ?? [],
            req.requestId,
          )
        : await this.submissions.submitSelfCheck(
            req.user,
            id,
            mode,
            files ?? [],
            req.requestId,
          );
    if (reused) res.status(200);
    return view;
  }

  @UseGuards(AuthJwtGuard)
  @Get('assignments/:id/submissions')
  list(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Query() query: ListSubmissionsQueryDto,
  ) {
    return this.submissions.list(
      req.user,
      id,
      query.mode,
      req.requestId,
      query.mine === 'true',
    );
  }

  @UseGuards(AuthJwtGuard)
  @Get('submissions/:id')
  get(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.submissions.get(req.user, id, req.requestId);
  }
}
