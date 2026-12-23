import {
  Body,
  Controller,
  Get,
  Param,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Roles } from 'src/common/decorators/roles.decorator';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { UpdateCheckConfigDto } from 'src/model/dtos/check-config/updateCheckConfig.dto';
import { Role } from 'src/model/schemas/user.schema';
import {
  AssignmentAccess,
  AssignmentManageGuard,
} from '../assignment/assignment-access';
import { AuthJwtGuard } from '../guards/jwt.guard';
import { CheckConfigService } from './check-config.service';

// Cấu hình tự kiểm tra của một bài tập lớn (C9 của hợp đồng M4).
@Controller('assignments/:id')
export class CheckConfigController {
  constructor(
    private readonly access: AssignmentAccess,
    private readonly checkConfig: CheckConfigService,
  ) {}

  @UseGuards(AuthJwtGuard)
  @Get('check-config')
  async getConfig(@Req() req, @Param('id') id: string) {
    return this.checkConfig.view(await this.access.findVisible(req.user, id));
  }

  @UseGuards(AuthJwtGuard, RolesGuard, AssignmentManageGuard)
  @Roles(Role.LECTURE, Role.ADMIN)
  @Put('check-config')
  updateConfig(@Req() req, @Body() dto: UpdateCheckConfigDto) {
    return this.checkConfig.update(req.assignment, dto);
  }
}
