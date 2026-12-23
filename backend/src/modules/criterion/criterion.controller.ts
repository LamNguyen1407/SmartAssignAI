import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { Roles } from 'src/common/decorators/roles.decorator';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { CreateCriterionDto } from 'src/model/dtos/criterion/createCriterion.dto';
import { UpdateCriterionDto } from 'src/model/dtos/criterion/updateCriterion.dto';
import { Role } from 'src/model/schemas/user.schema';
import { AuthJwtGuard } from '../guards/jwt.guard';
import { CriterionService } from './criterion.service';

// Tiêu chí chấm (H4 của hợp đồng M5); quyền trên bài kiểm ở CriterionService.
@Controller()
@UseGuards(AuthJwtGuard, RolesGuard)
@Roles(Role.LECTURE, Role.ADMIN)
export class CriterionController {
  constructor(private readonly criteria: CriterionService) {}

  @Get('assignments/:id/criteria')
  list(@Req() req, @Param('id') id: string) {
    return this.criteria.list(req.user, id);
  }

  @Post('assignments/:id/criteria')
  create(
    @Req() req,
    @Param('id') id: string,
    // transform: mã chuẩn đầu ra được chuẩn hoá về NFC trong DTO.
    @Body(new ValidationPipe({ transform: true })) dto: CreateCriterionDto,
  ) {
    return this.criteria.create(req.user, id, dto);
  }

  @Patch('criteria/:id')
  update(
    @Req() req,
    @Param('id') id: string,
    @Body(new ValidationPipe({ transform: true })) dto: UpdateCriterionDto,
  ) {
    return this.criteria.update(req.user, id, dto);
  }

  @HttpCode(204)
  @Delete('criteria/:id')
  remove(@Req() req, @Param('id') id: string) {
    return this.criteria.remove(req.user, id);
  }
}
