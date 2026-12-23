import {
  IsIn,
  IsOptional,
  IsString,
  Length,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import {
  TEST_GROUP_COMPARES,
  TEST_GROUP_KINDS,
  TEST_GROUP_VISIBILITIES,
  TestGroupCompare,
  TestGroupKind,
  TestGroupVisibility,
} from 'src/model/schemas/testGroup.schema';
import { COMPILE_COMMAND_MAX_LENGTH } from 'src/modules/check-config/compile-command';

// Field chữ đi kèm file trong multipart; `compileCommand` rỗng coi như không có.
export class CreateTestGroupDto {
  @IsString()
  @Length(1, 100)
  name: string;

  @IsIn(TEST_GROUP_KINDS)
  kind: TestGroupKind;

  @IsIn(TEST_GROUP_COMPARES)
  compare: TestGroupCompare;

  @IsOptional()
  @IsString()
  @MaxLength(COMPILE_COMMAND_MAX_LENGTH)
  compileCommand?: string;

  @IsOptional()
  @IsIn(TEST_GROUP_VISIBILITIES)
  visibility?: TestGroupVisibility;
}

export class UpdateTestGroupDto {
  // ValidateIf thay IsOptional: IsOptional cho qua cả null.
  @ValidateIf((o) => o.name !== undefined)
  @IsString()
  @Length(1, 100)
  name?: string;

  @ValidateIf((o) => o.compare !== undefined)
  @IsIn(TEST_GROUP_COMPARES)
  compare?: TestGroupCompare;

  @IsOptional()
  @IsString()
  @MaxLength(COMPILE_COMMAND_MAX_LENGTH)
  compileCommand?: string | null;
}
