import { Controller, Get, Param, Req, UseGuards } from '@nestjs/common';
import { AuthJwtGuard } from '../guards/jwt.guard';
import { AssessmentService } from './assessment.service';

// Bản đánh giá cho người quản lý bài (H4 của hợp đồng M5). Không dùng RolesGuard: người không có quyền
// phải nhận 404 như id lạ, không phải 403.
@Controller('assessments')
@UseGuards(AuthJwtGuard)
export class AssessmentController {
  constructor(private readonly assessments: AssessmentService) {}

  @Get(':id')
  get(@Req() req, @Param('id') id: string) {
    return this.assessments.get(req.user, id);
  }
}
