import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Criterion, CriterionSchema } from 'src/model/schemas/criterion.schema';
import { TestGroup, TestGroupSchema } from 'src/model/schemas/testGroup.schema';
import { AssignmentModule } from '../assignment/assignment.module';
import { CriterionController } from './criterion.controller';
import { CriterionService } from './criterion.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Criterion.name, schema: CriterionSchema },
      { name: TestGroup.name, schema: TestGroupSchema },
    ]),
    AssignmentModule,
  ],
  controllers: [CriterionController],
  providers: [CriterionService],
  exports: [CriterionService],
})
export class CriterionModule {}
