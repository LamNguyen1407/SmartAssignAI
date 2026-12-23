import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Roles } from 'src/common/decorators/roles.decorator';
import { RolesGuard } from 'src/common/guards/roles.guard';
import {
  CreateTestGroupDto,
  UpdateTestGroupDto,
} from 'src/model/dtos/check-config/testGroup.dto';
import { UpdateCheckConfigDto } from 'src/model/dtos/check-config/updateCheckConfig.dto';
import { Role } from 'src/model/schemas/user.schema';
import {
  AssignmentAccess,
  AssignmentManageGuard,
} from '../assignment/assignment-access';
import { AuthJwtGuard } from '../guards/jwt.guard';
import { CheckConfigService } from './check-config.service';
import { StarterService } from './starter.service';
import { TestGroupService } from './test-group.service';

// Cấu hình tự kiểm tra của một bài tập lớn (C9 của hợp đồng M4).
@Controller('assignments/:id')
export class CheckConfigController {
  constructor(
    private readonly access: AssignmentAccess,
    private readonly checkConfig: CheckConfigService,
    private readonly starters: StarterService,
    private readonly testGroups: TestGroupService,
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

  @UseGuards(AuthJwtGuard)
  @Get('test-groups')
  async listTestGroups(@Req() req, @Param('id') id: string) {
    const assignment = await this.access.findVisible(req.user, id);
    return this.testGroups.list(req.user, assignment);
  }

  @UseGuards(AuthJwtGuard, RolesGuard, AssignmentManageGuard)
  @Roles(Role.LECTURE, Role.ADMIN)
  @UseInterceptors(FileInterceptor('file'))
  @Post('test-groups')
  createTestGroup(
    @Req() req,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() dto: CreateTestGroupDto,
  ) {
    return this.testGroups.create(req.user, req.assignment, file, dto);
  }

  @UseGuards(AuthJwtGuard, RolesGuard, AssignmentManageGuard)
  @Roles(Role.LECTURE, Role.ADMIN)
  @Patch('test-groups/:groupId')
  updateTestGroup(
    @Req() req,
    @Param('groupId') groupId: string,
    @Body() dto: UpdateTestGroupDto,
  ) {
    return this.testGroups.update(req.assignment, groupId, dto);
  }

  @UseGuards(AuthJwtGuard, RolesGuard, AssignmentManageGuard)
  @Roles(Role.LECTURE, Role.ADMIN)
  @UseInterceptors(FileInterceptor('file'))
  @Put('test-groups/:groupId/file')
  replaceTestGroupFile(
    @Req() req,
    @Param('groupId') groupId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.testGroups.replaceFile(req.assignment, groupId, file);
  }

  @UseGuards(AuthJwtGuard, RolesGuard, AssignmentManageGuard)
  @Roles(Role.LECTURE, Role.ADMIN)
  @HttpCode(204)
  @Delete('test-groups/:groupId')
  removeTestGroup(@Req() req, @Param('groupId') groupId: string) {
    return this.testGroups.remove(req.assignment, groupId);
  }
}
