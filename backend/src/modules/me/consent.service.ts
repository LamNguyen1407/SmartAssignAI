import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { User } from 'src/model/schemas/user.schema';

// Phiên bản câu chữ đồng ý hiện hành (F12); chủ repo duyệt câu chữ bản 2 ngày
// 2026-12-13. Frontend giữ hằng cùng giá trị ở `LLM_CONSENT_VI.version`; M5 thêm
// ý về đánh giá bài thì tăng cả hai lên 3.
export const LLM_CONSENT_VERSION = 2;

@Injectable()
export class ConsentService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<User>,
  ) {}

  async hasConsented(
    userId: string,
    minVersion = LLM_CONSENT_VERSION,
  ): Promise<boolean> {
    const user = await this.userModel
      .findById(userId)
      .select('llmConsentAt llmConsentVersion')
      .exec();
    return (
      user?.llmConsentAt != null && (user.llmConsentVersion ?? 0) >= minVersion
    );
  }

  // `consentedAt` chỉ khác null khi đã đồng ý phiên bản hiện hành.
  async status(
    userId: string,
  ): Promise<{ consentedAt: Date | null; version: number }> {
    const user = await this.userModel
      .findById(userId)
      .select('llmConsentAt llmConsentVersion')
      .exec();
    const consented =
      user?.llmConsentAt != null &&
      (user.llmConsentVersion ?? 0) >= LLM_CONSENT_VERSION;
    return {
      consentedAt: consented ? (user!.llmConsentAt ?? null) : null,
      version: LLM_CONSENT_VERSION,
    };
  }

  // Lặp lại cùng phiên bản giữ thời điểm đầu; phiên bản mới ghi thời điểm mới.
  // Một lệnh nguyên tử: `$ne` khớp cả tài liệu thiếu field.
  async give(userId: string): Promise<Date> {
    await this.userModel
      .updateOne(
        { _id: userId, llmConsentVersion: { $ne: LLM_CONSENT_VERSION } },
        {
          $set: {
            llmConsentAt: new Date(),
            llmConsentVersion: LLM_CONSENT_VERSION,
          },
        },
      )
      .exec();
    const user = await this.userModel
      .findById(userId)
      .select('llmConsentAt')
      .exec();
    if (!user?.llmConsentAt) throw new NotFoundException('User not found');
    return user.llmConsentAt;
  }
}
