import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { CourseService } from './course.service';
import { Course } from 'src/model/schemas/course.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import { Metadata } from 'src/model/schemas/metadata.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { Message } from 'src/model/schemas/message.schema';
import { Assignment } from 'src/model/schemas/assignment.schema';
import { fakeModel } from '../../../test/helpers/fake-model';

describe('CourseService', () => {
  let service: CourseService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CourseService,
        ...[
          Course,
          DocumentFile,
          Metadata,
          ChatSession,
          Message,
          Assignment,
        ].map((schema) => ({
          provide: getModelToken(schema.name),
          useValue: fakeModel(),
        })),
      ],
    }).compile();

    service = module.get<CourseService>(CourseService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
