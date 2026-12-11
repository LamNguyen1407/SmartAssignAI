import {
  IsArray,
  IsInt,
  IsMongoId,
  IsOptional,
  IsString,
  Length,
  Min,
} from 'class-validator';

export class CreateAssignmentDto {
  @IsMongoId()
  courseId: string;

  @IsString()
  @Length(1, 20)
  semester: string;

  @IsInt()
  @Min(1)
  index: number;

  @IsString()
  @Length(1, 200)
  title: string;

  @IsOptional()
  @IsArray()
  @IsMongoId({ each: true })
  lecturerIds?: string[];
}
