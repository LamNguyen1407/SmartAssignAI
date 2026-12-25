import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { apiError } from 'src/common/api-error';
import { revisionFilter } from 'src/common/revision-filter';
import { UpdateCheckConfigDto } from 'src/model/dtos/check-config/updateCheckConfig.dto';
import {
  Assignment,
  AssignmentDocument,
} from 'src/model/schemas/assignment.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import { CheckRules, validateRules, validateSubmitFiles } from './check-rules';
import { requireCompileCommand } from './compile-command';

export interface StarterView {
  documentId: string;
  filename: string;
  size: number;
  version: number;
  createdAt: Date;
}

export interface CheckConfigView {
  assignmentId: string;
  compileCommand: string | null;
  submitFiles: string[];
  rules: CheckRules;
  starter: StarterView | null;
  ready: boolean;
  revision: number;
}

export function toStarterView(doc: DocumentFile): StarterView {
  return {
    documentId: String(doc._id),
    filename: doc.filename,
    size: doc.size,
    version: doc.version,
    createdAt: (doc as DocumentFile & { createdAt: Date }).createdAt,
  };
}

@Injectable()
export class CheckConfigService {
  constructor(
    @InjectModel(Assignment.name)
    private readonly assignmentModel: Model<AssignmentDocument>,
    @InjectModel(DocumentFile.name)
    private readonly fileModel: Model<DocumentFile>,
  ) {}

  async view(assignment: Assignment): Promise<CheckConfigView> {
    const starter = assignment.currentStarterId
      ? await this.fileModel.findById(assignment.currentStarterId).exec()
      : null;
    return {
      assignmentId: String(assignment['_id']),
      compileCommand: assignment.compileCommand,
      submitFiles: [...assignment.submitFiles],
      rules: {
        allowedIncludes: [...assignment.rules.allowedIncludes],
        bannedPatterns: [...assignment.rules.bannedPatterns],
      },
      starter: starter ? toStarterView(starter) : null,
      ready:
        assignment.compileCommand !== null && assignment.submitFiles.length > 0,
      revision: assignment.checkConfigRevision ?? 0,
    };
  }

  async update(
    assignment: AssignmentDocument,
    dto: UpdateCheckConfigDto,
  ): Promise<CheckConfigView> {
    const locked = dto.revision !== undefined && dto.revision !== null;
    const updated = await this.assignmentModel
      .findOneAndUpdate(
        {
          _id: assignment._id,
          ...(locked
            ? { checkConfigRevision: revisionFilter(dto.revision) }
            : {}),
        },
        {
          $set: {
            compileCommand:
              dto.compileCommand === null
                ? null
                : requireCompileCommand(dto.compileCommand),
            submitFiles: validateSubmitFiles(dto.submitFiles),
            rules: validateRules(dto.rules),
          },
          $inc: { checkConfigRevision: 1 },
        },
        { new: true },
      )
      .exec();
    if (!updated && locked) {
      throw apiError(
        'edit_conflict',
        'Cấu hình tự kiểm tra vừa được người khác sửa, hãy tải lại',
      );
    }
    if (!updated) throw new NotFoundException('Assignment not found');
    return this.view(updated);
  }
}
