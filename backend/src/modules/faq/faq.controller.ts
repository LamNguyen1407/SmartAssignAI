import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { Roles } from 'src/common/decorators/roles.decorator';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { RequestWithId } from 'src/common/request-id.middleware';
import { CreateFaqDto } from 'src/model/dtos/faq/createFaq.dto';
import { ListFaqDto } from 'src/model/dtos/faq/listFaq.dto';
import { ReviseFaqDto } from 'src/model/dtos/faq/reviseFaq.dto';
import { Role } from 'src/model/schemas/user.schema';
import { AuthJwtGuard } from '../guards/jwt.guard';
import { LlmConsentGuard } from '../me/llm-consent.guard';
import { FaqService } from './faq.service';

@Controller('faq')
@UseGuards(AuthJwtGuard, RolesGuard)
@Roles(Role.LECTURE, Role.ADMIN)
export class FaqController {
  constructor(private readonly faq: FaqService) {}

  @Get()
  list(@Req() req: RequestWithId & { user }, @Query() dto: ListFaqDto) {
    return this.faq.list(req.user, dto, req.requestId);
  }

  // Văn bản FAQ đi tới nhà cung cấp embedding nên cần đồng ý như route tải đề (C11).
  @UseGuards(LlmConsentGuard)
  @Post()
  create(
    @Req() req: RequestWithId & { user },
    @Body(new ValidationPipe({ transform: true })) dto: CreateFaqDto,
  ) {
    return this.faq.create(req.user, dto, req.requestId);
  }

  @Get(':id')
  get(@Req() req: RequestWithId & { user }, @Param('id') id: string) {
    return this.faq.get(req.user, id, req.requestId);
  }

  @UseGuards(LlmConsentGuard)
  @Post(':id/revise')
  revise(
    @Req() req: RequestWithId & { user },
    @Param('id') id: string,
    @Body(new ValidationPipe({ transform: true })) dto: ReviseFaqDto,
  ) {
    return this.faq.revise(req.user, id, dto, req.requestId);
  }

  @HttpCode(200)
  @Post(':id/retire')
  retire(@Req() req: RequestWithId & { user }, @Param('id') id: string) {
    return this.faq.retire(req.user, id, req.requestId);
  }
}
