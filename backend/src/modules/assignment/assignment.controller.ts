import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  ValidationPipe,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Roles } from 'src/common/decorators/roles.decorator';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { RequestWithId } from 'src/common/request-id.middleware';
import { ConfirmSpecDto } from 'src/model/dtos/assignment/confirmSpec.dto';
import { CreateAssignmentDto } from 'src/model/dtos/assignment/createAssignment.dto';
import { ListAssignmentsQueryDto } from 'src/model/dtos/assignment/listAssignments.dto';
import { ReembedSpecDto } from 'src/model/dtos/assignment/reembedSpec.dto';
import { UpdateAssignmentDto } from 'src/model/dtos/assignment/updateAssignment.dto';
import { UploadSpecDto } from 'src/model/dtos/assignment/uploadSpec.dto';
import { Role } from 'src/model/schemas/user.schema';
import { AuthJwtGuard } from '../guards/jwt.guard';
import { LlmConsentGuard } from '../me/llm-consent.guard';
import { AssignmentManageGuard } from './assignment-access';
import { AssignmentService } from './assignment.service';
import { SpecVersionService } from './spec-version.service';

@Controller('assignments')
export class AssignmentController {
  constructor(
    private readonly assignmentService: AssignmentService,
    private readonly specVersions: SpecVersionService,
  ) {}

  @UseGuards(AuthJwtGuard)
  @Get()
  list(@Req() req, @Query() query: ListAssignmentsQueryDto) {
    return this.assignmentService.list(req.user, query);
  }

  @UseGuards(AuthJwtGuard)
  @Get(':id')
  get(@Req() req, @Param('id') id: string) {
    return this.assignmentService.get(req.user, id);
  }

  @UseGuards(AuthJwtGuard, RolesGuard)
  @Roles(Role.LECTURE, Role.ADMIN)
  @Post()
  create(@Req() req, @Body() dto: CreateAssignmentDto) {
    return this.assignmentService.create(req.user, dto);
  }

  @UseGuards(AuthJwtGuard, RolesGuard, AssignmentManageGuard)
  @Roles(Role.LECTURE, Role.ADMIN)
  @Patch(':id')
  async update(
    @Req() req: RequestWithId & { user; assignment },
    @Body() dto: UpdateAssignmentDto,
  ) {
    const view = await this.assignmentService.update(
      req.user,
      req.assignment,
      dto,
    );
    if (dto.status === 'open') {
      await this.specVersions.announceOnOpen(req.assignment, req.requestId);
    }
    return view;
  }

  // Guard (vai trò, quyền trên bài) chạy trước interceptor của multer: người không
  // có quyền không đẩy được file vào bộ nhớ.
  @UseGuards(AuthJwtGuard, RolesGuard, AssignmentManageGuard, LlmConsentGuard)
  @Roles(Role.LECTURE, Role.ADMIN)
  @UseInterceptors(FileInterceptor('file'))
  @Post(':id/spec-versions')
  uploadSpec(
    @Req() req: RequestWithId & { user; assignment },
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() dto: UploadSpecDto,
  ) {
    return this.specVersions.upload(
      req.user,
      req.assignment,
      file,
      dto,
      req.requestId,
    );
  }

  @UseGuards(AuthJwtGuard, RolesGuard, AssignmentManageGuard)
  @Roles(Role.LECTURE, Role.ADMIN)
  @Get(':id/spec-versions')
  listSpecs(@Req() req: RequestWithId & { assignment }) {
    return this.specVersions.list(req.assignment, req.requestId);
  }

  @UseGuards(AuthJwtGuard, RolesGuard, AssignmentManageGuard)
  @Roles(Role.LECTURE, Role.ADMIN)
  @Get(':id/spec-versions/:documentId')
  getSpec(
    @Req() req: RequestWithId & { assignment },
    @Param('documentId') documentId: string,
  ) {
    return this.specVersions.get(req.assignment, documentId, req.requestId);
  }

  @UseGuards(AuthJwtGuard, RolesGuard, AssignmentManageGuard)
  @Roles(Role.LECTURE, Role.ADMIN)
  @Get(':id/spec-versions/:documentId/diff')
  diffSpec(
    @Req() req: RequestWithId & { assignment },
    @Param('documentId') documentId: string,
  ) {
    return this.specVersions.diff(req.assignment, documentId, req.requestId);
  }

  @UseGuards(AuthJwtGuard, RolesGuard, AssignmentManageGuard)
  @Roles(Role.LECTURE, Role.ADMIN)
  @HttpCode(200)
  @Post(':id/spec-versions/:documentId/confirm')
  confirmSpec(
    @Req() req: RequestWithId & { user; assignment },
    @Param('documentId') documentId: string,
    @Body(new ValidationPipe({ transform: true })) dto: ConfirmSpecDto,
  ) {
    return this.specVersions.confirm(
      req.assignment,
      documentId,
      dto,
      req.user,
      req.requestId,
    );
  }

  @UseGuards(AuthJwtGuard, RolesGuard, AssignmentManageGuard, LlmConsentGuard)
  @Roles(Role.LECTURE, Role.ADMIN)
  @HttpCode(200)
  @Post(':id/spec-versions/:documentId/retry')
  retrySpec(
    @Req() req: RequestWithId & { assignment },
    @Param('documentId') documentId: string,
  ) {
    return this.specVersions.retry(req.assignment, documentId, req.requestId);
  }

  @UseGuards(AuthJwtGuard, RolesGuard, AssignmentManageGuard, LlmConsentGuard)
  @Roles(Role.LECTURE, Role.ADMIN)
  @HttpCode(200)
  @Post(':id/spec-versions/:documentId/reembed')
  reembedSpec(
    @Req() req: RequestWithId & { assignment },
    @Param('documentId') documentId: string,
    @Body() dto: ReembedSpecDto,
  ) {
    return this.specVersions.reembed(
      req.assignment,
      documentId,
      dto,
      req.requestId,
    );
  }

  @UseGuards(AuthJwtGuard, RolesGuard, AssignmentManageGuard)
  @Roles(Role.LECTURE, Role.ADMIN)
  @HttpCode(204)
  @Delete(':id/spec-versions/:documentId')
  removeSpec(
    @Req() req: RequestWithId & { assignment },
    @Param('documentId') documentId: string,
  ) {
    return this.specVersions.remove(req.assignment, documentId, req.requestId);
  }
}
