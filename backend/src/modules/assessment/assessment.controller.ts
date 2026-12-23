import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AssessmentActionDto } from 'src/model/dtos/assessment/assessmentAction.dto';
import { PatchAssessmentDto } from 'src/model/dtos/assessment/patchAssessment.dto';
import { AuthJwtGuard } from '../guards/jwt.guard';
import { AssessmentReviewService } from './assessment-review.service';
import { AssessmentService } from './assessment.service';

// Bản đánh giá cho người quản lý bài (H4 của hợp đồng M5). Không dùng RolesGuard: người không có quyền
// phải nhận 404 như id lạ, không phải 403.
@Controller('assessments')
@UseGuards(AuthJwtGuard)
export class AssessmentController {
  constructor(
    private readonly assessments: AssessmentService,
    private readonly reviews: AssessmentReviewService,
  ) {}

  @Get(':id')
  get(@Req() req, @Param('id') id: string) {
    return this.assessments.get(req.user, id);
  }

  @Patch(':id')
  patch(@Req() req, @Param('id') id: string, @Body() dto: PatchAssessmentDto) {
    return this.reviews.patch(req.user, id, dto);
  }

  @HttpCode(200)
  @Post(':id/review')
  review(
    @Req() req,
    @Param('id') id: string,
    @Body() { revision }: AssessmentActionDto,
  ) {
    return this.reviews.review(req.user, id, revision);
  }

  @HttpCode(200)
  @Post(':id/release')
  release(
    @Req() req,
    @Param('id') id: string,
    @Body() { revision }: AssessmentActionDto,
  ) {
    return this.reviews.release(req.user, id, revision);
  }

  @HttpCode(200)
  @Post(':id/withdraw')
  withdraw(
    @Req() req,
    @Param('id') id: string,
    @Body() { revision }: AssessmentActionDto,
  ) {
    return this.reviews.withdraw(req.user, id, revision);
  }
}
