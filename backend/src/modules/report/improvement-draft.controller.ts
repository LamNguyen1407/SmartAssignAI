import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { Roles } from 'src/common/decorators/roles.decorator';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { RequestWithId } from 'src/common/request-id.middleware';
import { UpdateDraftDto } from 'src/model/dtos/report/updateDraft.dto';
import { Role } from 'src/model/schemas/user.schema';
import { AuthUser } from '../assignment/assignment-access';
import { AuthJwtGuard } from '../guards/jwt.guard';
import { LlmConsentGuard } from '../me/llm-consent.guard';
import { ImprovementDraftService } from './improvement-draft.service';

type AuthedRequest = RequestWithId & { user: AuthUser };

@Controller('assignments/:id/reports/improvement-drafts')
@UseGuards(AuthJwtGuard, RolesGuard)
@Roles(Role.LECTURE, Role.ADMIN)
export class ImprovementDraftController {
  constructor(private readonly drafts: ImprovementDraftService) {}

  // Số liệu của lớp, tiêu đề và mã giả danh của người gọi đi tới nhà cung cấp LLM (C3).
  @UseGuards(LlmConsentGuard)
  @Post()
  create(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.drafts.create(req.user, id, req.requestId);
  }

  @Get()
  list(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.drafts.list(req.user, id);
  }

  // `transform: true` để dto.editedText là chuỗi đã trim (ValidationPipe toàn cục không transform).
  @Patch(':draftId')
  update(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('draftId') draftId: string,
    @Body(new ValidationPipe({ transform: true })) dto: UpdateDraftDto,
  ) {
    return this.drafts.update(req.user, id, draftId, dto.editedText);
  }
}
