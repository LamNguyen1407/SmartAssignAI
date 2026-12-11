import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Roles } from 'src/common/decorators/roles.decorator';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { CreateAssignmentDto } from 'src/model/dtos/assignment/createAssignment.dto';
import { ListAssignmentsQueryDto } from 'src/model/dtos/assignment/listAssignments.dto';
import { UpdateAssignmentDto } from 'src/model/dtos/assignment/updateAssignment.dto';
import { Role } from 'src/model/schemas/user.schema';
import { AuthJwtGuard } from '../guards/jwt.guard';
import { AssignmentManageGuard } from './assignment-access';
import { AssignmentService } from './assignment.service';

@Controller('assignments')
export class AssignmentController {
  constructor(private readonly assignmentService: AssignmentService) {}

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
  update(@Req() req, @Body() dto: UpdateAssignmentDto) {
    return this.assignmentService.update(req.user, req.assignment, dto);
  }
}
