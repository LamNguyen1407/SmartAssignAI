# A0: bản cũ trên đề mẫu (2026-12-13)

Đo theo `docs/eval/runbook-a0.md`, lần đo đầu sau khi M1 đã ở `main`.

datasetSha256: b9e6fbce9a3cfd23700449f3d8df923c289e4a4e8cd09bb100624ed5fe5eff86

## Mã đã chạy

- Commit đo: `399d4c26ed3d34d348b0291c7b406344ab49957e` (commit cuối của M0 trên `main`). Tag `v1-baseline` gắn vào commit này.
- Commit này đã có bản vá `courseId`: `83a37d0a485769d845fdbc0e579b67f32cd23cb7` (2026-12-11). Bản vá lọc `$vectorSearch` và `$search` theo `courseId` kiểu ObjectId.
- Chạy trong worktree tách rời `../smartassign-a0` tại `399d4c2`, dùng compose dev của commit đó (`mongo` + `embed`) trong project `smartassign-dev`. Database riêng: `smartassign_a0_20261213`.
- Khi đo, `git status --porcelain backend` trong worktree không in gì.
- `a0_runner` chạy bằng `ai/.venv` của `main`.
- Ngày chạy: 2026-12-13, khoảng 01:28–01:35 (+07).

## Điều kiện đo

- MongoDB Atlas cục bộ `mongodb/mongodb-atlas-local:8.0.4`, không phải cluster Atlas.
- Ba search index dựng lại từ `deploy/mongo/search-indexes.js` của `399d4c2` (`cosine`, 384 chiều, `courseId` kiểu `objectId`). Chưa đối chiếu với index thật.
- Model embedding: `sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2` (`test.py:13`, service `embed`).
- Tham số gọi model của bản cũ: temperature 0.1 ở các lời gọi Groq (`backend/src/modules/chat/chat.service.ts:201,513,552,622,729,771` tại `399d4c2`). Các lời gọi Gemini dùng mặc định của nhà cung cấp. A0 không chạy ở nhiệt độ 0 như eval plan mục 5 yêu cầu cho v2.
- Đề `sample-ktlt-01`, specVersion `1.1`, tải lên từ `ai/evaluation/fixtures/sample-spec/spec.md` qua `POST /chat/semantic-chunk`.
- Bộ câu hỏi `ai/evaluation/datasets/sample-v0.jsonl`; mã băm ở đầu file.

### Sai lệch so với runbook

1. **Chỉ chạy tập `test`.** Chạy 19 câu (23 lượt hỏi) với `--split test`, không chạy 13 câu `dev`.
   - Lý do: chủ repo yêu cầu giảm số lời gọi vì key là gói miễn phí.
   - Tiêu chí so A0 với A2 (`ai/evaluation/acceptance.py`, check `correctness_vs_a0`) chỉ dùng tập `test`. Vì vậy `summary.md` ghi 13 câu `dev` là "chưa chạy"; đó là chủ ý, không phải lỗi.
2. **`courseId` của chunk lưu dạng chuỗi.**
   - Tại `399d4c2`, `backend/src/model/schemas/metadata.schema.ts:11-12` khai `type: mongoose.Types.ObjectId`. Mongoose 8.18.2 hiểu khai báo này là kiểu `Mixed` (đã thử: `MetadataSchema.path('courseId').instance` trả `Mixed`), nên lượt tải đề lưu `courseId` dạng chuỗi.
   - Bản vá `83a37d0` lại lọc tìm kiếm theo ObjectId. Kết quả: lần kiểm 4.4 đầu ra `chunks 0`, không tìm được chunk nào.
   - Đã đổi `courseId` của 36 chunk sang ObjectId bằng mongosh:
     ```
     db.metadatas.updateMany({ courseId: "<id>" }, [{ $set: { courseId: { $toObjectId: "$courseId" } } }])
     ```
     Sau đó đợi index đồng bộ rồi kiểm lại. Không sửa code.
   - Cache ngữ nghĩa (`cacheanswers`, 19 bản ghi sau lượt chạy) cũng lưu `courseId` dạng chuỗi, trong khi bước tra cache lọc theo ObjectId, nên cache không bao giờ trúng. Mỗi câu trong lượt này đều đi tới LLM. Môi trường production dùng cùng code nên cũng gặp lỗi này.
3. **Không chấm tay.** Toàn bộ 19 câu chấm bằng người chấm LLM (quyết định D3 của chủ repo, 2026-12-13); `grading.csv` để trống cột `score`. Phiếu chấm tay chỉ dùng cho 6 câu tính kappa ở runbook M1.

## Kiểm tra bước 4.4

| Thời điểm | chunks | vector_index | full_text_search | vector_cache | vector_hits | text_hits |
| --- | --- | --- | --- | --- | --- | --- |
| Sau khi tải đề | 0 (`courseId` dạng chuỗi) | READY | READY | READY | — | — |
| Sau khi đổi sang ObjectId, trước khi chạy | 36 | READY | READY | READY | 3 | 3 |
| Sau lượt `run` (01:36 +07) | 36 | READY | READY | READY | 3 | 3 |

## Model

Bảng probe (bước 2, `backend/scripts/probe-models.ts`, mỗi model một lời gọi):

| role | requested | served | latencyMs | result |
| --- | --- | --- | --- | --- |
| geminiAnswer | gemini-3.5-flash-lite | gemini-3.5-flash-lite | 970 | ok |
| geminiLight | gemini-3.5-flash-lite | gemini-3.5-flash-lite | 456 | ok |
| groqLarge | openai/gpt-oss-120b | openai/gpt-oss-120b | 406 | ok |
| groqSmall | openai/gpt-oss-20b | openai/gpt-oss-20b | 515 | ok |

Model thật trong lượt chạy, đếm từ log backend (bước 6):

| Số lời gọi | role | requested | served |
| --- | --- | --- | --- |
| 23 | answer | gemini-3.5-flash-lite | gemini-3.5-flash-lite |
| 22 | classify | openai/gpt-oss-120b | openai/gpt-oss-120b |
| 1 | classify | gemini-3.5-flash-lite | gemini-3.5-flash-lite |
| 4 | rewrite | openai/gpt-oss-120b | openai/gpt-oss-120b |
| 19 | title | gemini-3.5-flash-lite | gemini-3.5-flash-lite |

Lời gọi dự phòng từ Groq sang Gemini: 1 (`classify`); `rewrite` và `summary` không có.

Hạn mức gói miễn phí:

- Groq `openai/gpt-oss-120b` và `openai/gpt-oss-20b`: 30 RPM, 1K RPD, 8K TPM, 200K TPD (console.groq.com/docs/rate-limits, đọc 2026-12-13).
- Gemini `gemini-3.5-flash-lite`: chưa ghi số (chưa kiểm chứng; xem aistudio.google.com/rate-limit của tài khoản).

## Kết quả

Xem `summary.md`. Trên 19 câu `test`: 0 câu lỗi. Độ trễ của lượt cuối mỗi câu: p50 18,2 s, p95 28,3 s (nhỏ nhất 2,2 s, lớn nhất 29,3 s).

## Chấm điểm

- Người chấm LLM: `evaluation.judge --kind a0 --split test`.
  - Model yêu cầu và model thật đều là `openai/gpt-oss-120b` (Groq); prompt `m1-v1`; temperature 0.
  - Chấm ngày 2026-12-13. Lần đầu chấm được 13 câu thì Groq báo hết hạn mức theo phút; chạy lại sau 70 s thì chấm nốt 6 câu.
  - Chi tiết trong `judge.json`, `judge.jsonl`, `grades.llm.csv`.
- Kết quả: 18/19 câu điểm 1, 1 câu điểm 0, trung bình 0,95 (n = 19, `split=test`).
  - Câu điểm 0 là `SAMPLE-026` (`not_in_spec`, hỏi về phúc khảo). Bản cũ bịa quy định "làm đơn phúc khảo theo quy định của nhà trường", trong khi đáp án chuẩn là đề không quy định.
- Không chấm tay: `grading.csv` để trống (sai lệch 3 ở trên).
