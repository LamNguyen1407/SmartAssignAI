import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { apiError } from 'src/common/api-error';
import {
  CHECK_CONFIG_LIMITS,
  CheckConfigLimits,
} from 'src/config/check-config';
import {
  Assignment,
  AssignmentDocument,
} from 'src/model/schemas/assignment.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import { AuthUser } from '../assignment/assignment-access';
import { FileStorage } from '../storage/file-storage';
import { StarterView, toStarterView } from './check-config.service';
import { inspectStarter, LayoutError } from './zip-layout';
import { ZipError } from './zip-reader';
import { requireZipFile, saveFileWithRecord } from './zip-upload';

@Injectable()
export class StarterService {
  private readonly logger = new Logger(StarterService.name);

  constructor(
    @InjectModel(Assignment.name)
    private readonly assignmentModel: Model<AssignmentDocument>,
    @InjectModel(DocumentFile.name)
    private readonly fileModel: Model<DocumentFile>,
    private readonly storage: FileStorage,
    @Inject(CHECK_CONFIG_LIMITS) private readonly limits: CheckConfigLimits,
  ) {}

  async upload(
    user: AuthUser,
    assignment: AssignmentDocument,
    file: Express.Multer.File | undefined,
  ): Promise<StarterView> {
    const { filename, data } = requireZipFile(file);
    this.inspect(data);

    const assignmentId = String(assignment._id);
    const doc = await saveFileWithRecord(
      this.storage,
      this.logger,
      { filename, data, metadata: { assignmentId, kind: 'starter' } },
      async (storageId) => {
        // $inc nguyên tử: hai lần tải đồng thời nhận hai số phiên bản khác nhau.
        const bumped = await this.assignmentModel
          .findOneAndUpdate(
            { _id: assignment._id },
            { $inc: { starterVersionSeq: 1 } },
            { new: true },
          )
          .exec();
        if (!bumped) throw new NotFoundException('Assignment not found');
        return this.fileModel.create({
          courseId: assignment.courseId,
          filename,
          url: '',
          mimetype: 'application/zip',
          size: data.length,
          userId: user.userId,
          assignmentId,
          kind: 'starter',
          version: bumped.starterVersionSeq,
          storageId,
        });
      },
    );
    // Chỉ bản mang số mới nhất được trỏ tới: lần tải cũ xong sau không ghi đè lần tải mới.
    const applied = await this.assignmentModel
      .updateOne(
        { _id: assignment._id, starterVersionSeq: doc.version },
        { $set: { currentStarterId: doc._id } },
      )
      .exec();
    if (applied.matchedCount === 0) {
      await this.discard(doc);
      throw apiError(
        'starter_upload_conflict',
        'Có lần tải file khung khác vừa diễn ra, hãy kiểm tra lại rồi tải lên nếu cần',
      );
    }
    return toStarterView(doc);
  }

  // Chỉ gỡ tham chiếu: job đang chạy còn đọc file cũ (D21).
  async remove(assignment: AssignmentDocument): Promise<void> {
    await this.assignmentModel
      .updateOne({ _id: assignment._id }, { $set: { currentStarterId: null } })
      .exec();
  }

  // Bản không được áp dụng chưa ai trỏ tới. Dọn hỏng chỉ log, không che mã 409.
  private async discard(doc: DocumentFile): Promise<void> {
    try {
      await this.fileModel.findByIdAndDelete(doc._id).exec();
      await this.storage.delete(doc.storageId);
    } catch (error) {
      this.logger.warn(
        `Không xoá được file khung bị từ chối documentId=${doc._id} storageId=${doc.storageId}: ${error.message}`,
      );
    }
  }

  private inspect(data: Buffer): void {
    try {
      inspectStarter(data, {
        maxEntries: this.limits.zipMaxEntries,
        maxUncompressedBytes: this.limits.zipMaxUncompressedBytes,
      });
    } catch (error) {
      if (error instanceof ZipError || error instanceof LayoutError) {
        throw apiError('invalid_zip', error.message);
      }
      throw error;
    }
  }
}
