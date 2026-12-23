import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  UseGuards,
  Query,
  Req,
  Put,
  ValidationPipe,
} from '@nestjs/common';
import { CourseService } from './course.service';
import { CourseOutcomesService } from './course-outcomes.service';
import { CreateCourseDto } from 'src/model/dtos/course/createCourse.dto';
import { UpdateCourseDto } from 'src/model/dtos/course/updateCourse.dto';
import { UpdateCourseOutcomesDto } from 'src/model/dtos/course/updateCourseOutcomes.dto';
import { AuthJwtGuard } from '../guards/jwt.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/model/schemas/user.schema';

@Controller('course')
export class CourseController {
  constructor(
    private readonly courseService: CourseService,
    private readonly courseOutcomes: CourseOutcomesService,
  ) {}

  @UseGuards(AuthJwtGuard, RolesGuard)
  @Post()
  @Roles(Role.ADMIN)
  async create(
    // whitelist: `outcomes` chỉ ghi qua PUT /course/:id/outcomes.
    @Body(new ValidationPipe({ whitelist: true }))
    createCourseDto: CreateCourseDto,
  ) {
    return await this.courseService.create(createCourseDto);
  }

  @UseGuards(AuthJwtGuard)
  @Get()
  async findAll() {
    return await this.courseService.findAll();
  }

  @UseGuards(AuthJwtGuard, RolesGuard)
  @Get('/getCourseWithFiles')
  @Roles(Role.ADMIN, Role.LECTURE)
  async getCourseWithFiles() {
    const data = await this.courseService.getCourseWithFiles();
    return data;
  }

  @UseGuards(AuthJwtGuard, RolesGuard)
  @Delete('/file')
  @Roles(Role.ADMIN, Role.LECTURE)
  async deleteFile(@Query('id') id: string) {
    console.log('here');
    console.log(id);
    const deletedFile = await this.courseService.deleteFile(id);
    if (!deletedFile) {
      return {
        message: 'File not found',
      };
    }
    return {
      message: 'File deleted successfully',
    };
  }

  @UseGuards(AuthJwtGuard)
  @Get(':id')
  async findOne(@Param('id') id: string) {
    return await this.courseService.findOne(id);
  }

  @UseGuards(AuthJwtGuard)
  @Get('/sessions/:sessionId')
  async findBySessionId(@Param('sessionId') sessionId: string, @Req() req) {
    return await this.courseService.findBySessionId(sessionId, req.user.userId);
  }

  @UseGuards(AuthJwtGuard, RolesGuard)
  @Patch('/:id')
  @Roles(Role.ADMIN)
  async update(
    @Param('id') id: string,
    @Body(new ValidationPipe({ whitelist: true }))
    updateCourseDto: UpdateCourseDto,
  ) {
    return await this.courseService.update(id, updateCourseDto);
  }

  @UseGuards(AuthJwtGuard, RolesGuard)
  @Put('/:id/outcomes')
  @Roles(Role.ADMIN, Role.LECTURE)
  updateOutcomes(
    @Req() req,
    @Param('id') id: string,
    // transform: mã được chuẩn hoá về NFC trong DTO.
    @Body(new ValidationPipe({ transform: true })) dto: UpdateCourseOutcomesDto,
  ) {
    return this.courseOutcomes.replace(req.user, id, dto);
  }

  @UseGuards(AuthJwtGuard, RolesGuard)
  @Delete('/:id')
  @Roles(Role.ADMIN)
  async remove(@Param('id') id: string) {
    return await this.courseService.remove(id);
  }
}
