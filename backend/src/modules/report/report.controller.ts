import { Controller, Get, Param, Req, UseGuards } from '@nestjs/common';
import { Roles } from 'src/common/decorators/roles.decorator';
import { RolesGuard } from 'src/common/guards/roles.guard';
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
}
