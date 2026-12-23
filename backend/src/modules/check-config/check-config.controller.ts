import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Put,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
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
import { StarterService } from './starter.service';

// Cấu hình tự kiểm tra của một bài tập lớn (C9 của hợp đồng M4).
@Controller('assignments/:id')
export class CheckConfigController {
  constructor(
    private readonly access: AssignmentAccess,
    private readonly checkConfig: CheckConfigService,
    private readonly starters: StarterService,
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

  @UseGuards(AuthJwtGuard, RolesGuard, AssignmentManageGuard)
  @Roles(Role.LECTURE, Role.ADMIN)
  @UseInterceptors(FileInterceptor('file'))
  @Put('starter')
  uploadStarter(
    @Req() req,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.starters.upload(req.user, req.assignment, file);
  }

  @UseGuards(AuthJwtGuard, RolesGuard, AssignmentManageGuard)
  @Roles(Role.LECTURE, Role.ADMIN)
  @HttpCode(204)
  @Delete('starter')
  removeStarter(@Req() req) {
    return this.starters.remove(req.assignment);
  }
}
