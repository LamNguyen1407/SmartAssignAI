import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { Roles } from 'src/common/decorators/roles.decorator';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { ReportQueryDto } from 'src/model/dtos/report/reportQuery.dto';
import { Role } from 'src/model/schemas/user.schema';
import { AuthJwtGuard } from '../guards/jwt.guard';
import { ReportService } from './report.service';

@Controller('assignments/:id/reports')
@UseGuards(AuthJwtGuard, RolesGuard)
@Roles(Role.LECTURE, Role.ADMIN)
export class ReportController {
  constructor(private readonly reports: ReportService) {}

  @Get('questions')
  questions(@Req() req, @Param('id') id: string) {
    return this.reports.questions(req.user, id);
  }

  @Get('outcomes')
  outcomes(
    @Req() req,
    @Param('id') id: string,
    @Query() query: ReportQueryDto,
  ) {
    return this.reports.outcomes(req.user, id, query.include === 'draft');
  }

  @Get('bridge')
  bridge(@Req() req, @Param('id') id: string, @Query() query: ReportQueryDto) {
    return this.reports.bridge(req.user, id, query.include === 'draft');
  }
}
