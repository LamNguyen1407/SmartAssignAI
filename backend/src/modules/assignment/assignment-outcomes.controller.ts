import {
  Body,
  Controller,
  Get,
  Put,
  Req,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { Roles } from 'src/common/decorators/roles.decorator';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { PutAssignmentOutcomesDto } from 'src/model/dtos/assignment/outcome.dto';
import { Role } from 'src/model/schemas/user.schema';
import { AuthJwtGuard } from '../guards/jwt.guard';
import { AssignmentManageGuard } from './assignment-access';
import { AssignmentOutcomesService } from './assignment-outcomes.service';

// Chuẩn đầu ra của đề (H4 của hợp đồng M5).
@Controller('assignments/:id/outcomes')
@UseGuards(AuthJwtGuard, RolesGuard, AssignmentManageGuard)
@Roles(Role.LECTURE, Role.ADMIN)
export class AssignmentOutcomesController {
  constructor(private readonly outcomes: AssignmentOutcomesService) {}

  @Get()
  get(@Req() req) {
    return this.outcomes.get(req.assignment);
  }

  @Put()
  put(
    @Req() req,
    // transform: mã được chuẩn hoá về NFC trong DTO.
    @Body(new ValidationPipe({ transform: true }))
    dto: PutAssignmentOutcomesDto,
  ) {
    return this.outcomes.put(req.assignment, dto);
  }
}
