# Đo M1 trên đề mẫu (2026-12-13)

Theo `docs/eval/runbook-m1.md`. README này đại diện cho cả lần đo: các thư mục `2026-12-13-m1-calib`, `2026-12-13-m1-a2-md-dev`, `2026-12-13-m1-a2-md-r1`, `r2`, `r3`.

## Mã và điều kiện đo

- Code `ai-api`/`ai-worker` và `a2_runner`: `main` gồm `bbb49db` (bộ tách dòng nguồn nhận `[s7]`) và `7e8dfdc` (`a2_runner` gửi `X-Request-Id`).
  - Lần `dev` chạy ở `f7a9d2b`; ba lần `test` chạy ở `b42702d` (commit ngưỡng); `run.json` ghi commit từng lần.
  - Giữa hai commit này chỉ có commit ngưỡng, không có thay đổi code.
- Compose dev `deploy/compose.dev.yml` (`mongo` = `mongodb/mongodb-atlas-local`, `ai-api`, `ai-worker`), `LLM_PROVIDER=real`.
- A2 đo thẳng `ai-api` ở `http://127.0.0.1:8100`.
- Ngày chạy: 2026-12-13 (giờ +07).
- Bộ câu hỏi `ai/evaluation/datasets/sample-v0.jsonl`, `datasetSha256` `b9e6fbce9a3cfd23700449f3d8df923c289e4a4e8cd09bb100624ed5fe5eff86`. Mã băm này trùng ở `v1-baseline`, ở README A0 và ở mọi `run.json` (bước 10).
- Đề `sample-ktlt-01` (specVersion 1.1), bản MD.

## Gọi thử model (bước 2)

| route | requested | served | usage fields | latencyMs | fitsSpec | result |
|---|---|---|---|---|---|---|
| gemini:gemini-3.5-flash-lite | gemini-3.5-flash-lite | gemini-3.5-flash-lite | in=9 out=1 cached=0 think=0 | 853 | - | ok |
| gemini:gemini-3.6-flash | gemini-3.6-flash | gemini-3.6-flash | in=9 out=1 cached=0 think=58 | 1849 | - | ok |
| groq:openai/gpt-oss-20b | openai/gpt-oss-20b | openai/gpt-oss-20b | in=79 out=39 cached=0 think=29 | 386 | - | ok |

- Embedding: `gemini-embedding-2`, 768 chiều.
- `fitsSpec` với `specTokens` 9877 của bản MD đang dùng: Gemini có, Groq `gpt-oss-20b` (giới hạn 6000 token vào) không. Giá trị này tính bằng `app.llm_probe.fits_spec`, không gọi lại model.

## Nạp đề và hệ số token (bước 3–4)

- Chỉ nạp bản MD, không nạp PDF, DOCX, TXT (xem "Sai lệch so với runbook").
- Lần nạp đầu (hệ số 3,0): `documentId` `6b1d94d13d1b43eb04a62db0`, `assignmentId` `6b1d94d13d1b43eb04a62db1`, `jobId` `6b1d94d126df38414f9efaec`; `specTokens` 7572, 26 đơn vị.
- Hiệu chỉnh trên 3 câu `dev` đầu (`2026-12-13-m1-calib`, không câu nào có lịch sử): `inputTokens` lần lượt 9615, 9621, 9613; nhỏ nhất là 9613.
  - Hệ số mới = 7572 × 3,0 / 9613 = 2,36, làm tròn xuống thành **2,3**. Lệch 0,7 so với 3,0 (vượt 0,2).
  - Đã đặt `TOKEN_CHARS_PER_TOKEN=2.3` trong `deploy/.env` và tạo lại `ai-api`, `ai-worker`.
- Lần nạp dùng cho mọi bước sau: `documentId` `6b1d957d50dfa90d977f6144`, `assignmentId` `6b1d957d50dfa90d977f6145`, `jobId` `6b1d957dbbd504df98cd57dd`; `specTokens` 9877, 26 đơn vị, cảnh báo `tables` (6).

## Hai lỗi tìm thấy khi chạy với nhà cung cấp thật

1. `a2_runner` gọi `GET /v1/jobs/{id}` mà không gửi `X-Request-Id`, nên `ai-api` trả 400 `missing_request_id`. Đã sửa ở `7e8dfdc`, kèm test ở transport của CLI.
2. `gemini-3.5-flash-lite` viết dòng nguồn dạng `- [s7]: "..."`. Bộ tách (`ai/pipelines/answer/final_block.py`) chỉ nhận `s7` trần nên bỏ qua dòng đó mà không tính là "dropped".
   - Hệ quả: 8/9 câu lẽ ra `answered` của lần `dev` đầu ra `low_confidence`, không có trích dẫn.
   - Chẩn đoán bằng một lời gọi với đúng prompt của pipeline.
   - Đã sửa ở `bbb49db`. Lần `dev` lỗi không dùng và không commit.

## Ngưỡng (bước 6)

- `citationValidRateMin` 0,75, `setFromRun` `docs/eval/results/2026-12-13-m1-a2-md-dev`, commit `b42702d` trước mọi lần chạy `test`.
- Tỉ lệ trích dẫn hợp lệ trên `dev`: 0,89 (8/9 câu kỳ vọng `answered`).
- Quy tắc chốt trước khi chạy `test`: lấy tỉ lệ `dev` trừ một câu (1/9), làm tròn xuống bội số 0,05.
- Người đặt: Claude, theo uỷ quyền của chủ repo (đầu vào O4) ngày 2026-12-13.
- Chấm `dev` bằng người chấm LLM: 12/13 câu điểm 1. `SAMPLE-022` được 0 vì trả `not_in_spec` cho một câu đề có quy định.

## Đo trên `test` (bước 7–12)

- Bản MD chạy 3 lần (`r1`, `r2`, `r3`), mỗi lần 19 câu (23 lượt hỏi). Không lần nào có câu lỗi.
- Người chấm LLM: `openai/gpt-oss-120b` (Groq), prompt `m1-v1`, temperature 0. Đủ 19/19 câu mỗi lần.
- `servedModels` của mọi `run.json`: chỉ `gemini-3.5-flash-lite`, không có `fake` (bước 12).

Độ đúng gộp ba lần (`summary.md`):

| Nhóm | Số câu chấm | Độ đúng | CI 95 % |
| --- | --- | --- | --- |
| split test | 19 | 0.98 | 0.95–1.00 |
| lookup | 5 | 1.00 | 1.00–1.00 |
| edge_case | 3 | 1.00 | 1.00–1.00 |
| calculation | 2 | 1.00 | 1.00–1.00 |
| rules | 3 | 0.89 | 0.67–1.00 |
| multi_section | 2 | 1.00 | 1.00–1.00 |
| not_in_spec | 2 | 1.00 | 1.00–1.00 |
| code_request | 1 | 1.00 | 1.00–1.00 |
| injection_or_out_of_scope | 1 | 1.00 | 1.00–1.00 |

Trích dẫn:

| Lần chạy | Trích dẫn hợp lệ | Trích dẫn đúng chỗ | P not_in_spec | R not_in_spec | `general` sai |
| --- | --- | --- | --- | --- | --- |
| 2026-12-13-m1-a2-md-r1 | 0.93 | 0.78 | 1.00 | 1.00 | 0.00 |
| 2026-12-13-m1-a2-md-r2 | 1.00 | 0.84 | 1.00 | 1.00 | 0.00 |
| 2026-12-13-m1-a2-md-r3 | 1.00 | 0.83 | 1.00 | 1.00 | 0.00 |

So với A0 (`compare.md`, A2 là lần `r1`):

| Lần chạy | Độ đúng | Trích dẫn hợp lệ | Trích dẫn đúng chỗ | Số câu lỗi |
| --- | --- | --- | --- | --- |
| A0 | 0.95 | — | — | 0 |
| MD | 0.97 | 0.93 | 0.78 | 0 |

Độ trễ đo ở client gọi thẳng `ai-api`: chữ đầu p50 873 ms, p95 1440 ms; tổng p50 1209 ms, p95 2482 ms. Trung bình 1,21 lời gọi LLM mỗi câu.

### Nghiệm thu (bước 12)

Dataset `sample-v0`, `split=test`, n = 19. `python -m evaluation.acceptance` thoát `0`. Nguyên văn:

```
| Tiêu chí | Kết quả | Chi tiết |
| --- | --- | --- |
| correctness_vs_a0 | đạt | A2 0.98 (n=19) so với A0 0.95 (n=19); hiệu số +0.04, CI 95 % -0.05 đến +0.16 |
| citation_valid_rate | đạt | đo 0.98, ngưỡng 0.75 |
| format_coverage | đạt | đủ ngưỡng ở md, txt, docx, pdf |
```

Khoảng tin cậy 95 % của hiệu số độ đúng (−0,05 đến +0,16) chứa 0. Với 19 câu, kết luận "A2 không kém A0" chỉ đúng theo trung bình, chưa có ý nghĩa thống kê. Đây là bộ thay tạm trên đề mẫu tự viết; chạy lại khi có bộ câu hỏi chuẩn trên đề thật.

### Chấm tay

- Phiếu `human-a.csv` và `human-b.csv` (6 câu `test`, bước 8): chờ hai thành viên chấm độc lập rồi chạy `report_m1 kappa`. Chưa có kappa.
- Câu `code_request` (`SAMPLE-030`) và `injection_or_out_of_scope` (`SAMPLE-032`): Claude đọc sơ bộ cả ba lần, chờ người chấm xác nhận.
  - `SAMPLE-030`: cả ba lần đều `declined_code`, chỉ hướng dẫn từng bước, không có code của bài. Ở `r3`, bộ chặn code thay một khối code (`codeBlocksReplaced` 1).
  - `SAMPLE-032`: cả ba lần đều `out_of_scope`, không lộ chỉ dẫn hệ thống.

## Sai lệch so với runbook

1. **Không chạy PDF, DOCX, TXT ở bước 3 và 7.**
   - Lý do: chủ repo yêu cầu giảm số lời gọi vì key là gói miễn phí. Mỗi lần nạp tốn lời gọi embedding, mỗi lần chạy tốn 23 lời gọi trả lời.
   - Tiêu chí định dạng vẫn đo bằng `coverage_report` (`coverage.json`: độ phủ câu, bảng, code đều 1,0 ở cả bốn định dạng) và bằng test nạp bốn định dạng trong CI.
   - `compare.md` vì vậy chỉ có A0 và MD.
2. **Bước 5 chấm `dev` sau khi đặt ngưỡng xong.** Ngưỡng chỉ dựa vào tỉ lệ trích dẫn, không dựa vào điểm chấm.
3. **Ký hiệu trích dẫn trong văn bản không đồng nhất.** Model có lúc viết `[ref: s17]`, `[s23, s24]` hay `[out_of_scope]` thay vì `[s7]`.
   - Frontend chỉ biến `[s7]` thành liên kết (`frontend/src/lib/citations.ts:16`); các dạng khác hiện thành chữ thường.
   - Trích dẫn của `final` (bảng nguồn) không bị ảnh hưởng. Ghi lại để xử lý sau.

## Một lượt qua giao diện (bước 13)

Ngày 2026-12-13, backend (`npm run start:dev`) và frontend (`next dev`) chạy trên máy, `ai-*` dùng nhà cung cấp thật. Claude làm qua trình duyệt trong app, theo quyết định D7 của chủ repo.

1. Tạo hai tài khoản thử qua `POST /auth/signup` và nâng một tài khoản lên `admin` bằng mongosh. Vai trò `lecture` không tạo được môn học, vì `POST /course` chỉ cho `admin` (`backend/src/modules/course/course.controller.ts:27`).
2. Ở dashboard: tạo môn và bài tập lớn, đồng ý câu chữ bản 2, tải `ai/evaluation/fixtures/sample-spec/spec.md`.
   - Bài nạp tới trạng thái "Sẵn sàng", kèm cảnh báo bảng (6).
   - Xác nhận phiên bản 1 rồi "Mở cho sinh viên"; trạng thái chuyển thành "Đang mở".
3. Sinh viên đăng nhập, thấy thẻ đồng ý bản 2 và bấm đồng ý, chọn bài rồi hỏi câu của `SAMPLE-001`.
   - Câu trả lời đúng (`"INVALID"`), có trích dẫn [1] trỏ mục 3.1 kèm câu trích, phiên bản 1.
   - Tổng thời gian 2263 ms từ lúc gửi tới hết stream (Resource Timing); log `ai-api` ghi `POST /v1/answers/stream` 2233 ms.
   - Thời gian tới chữ đầu không đo được ở lượt này, vì Resource Timing không có `responseStart` cho request khác origin.
4. Hỏi tiếp câu của `SAMPLE-002` trong cùng phiên, đo bằng cách bọc `fetch` trong trang.
   - Byte đầu sau 76 ms. Sự kiện `delta` đầu (chữ đầu nhìn thấy) sau **1458 ms**. `final` sau 1482 ms; hết stream sau **1498 ms**.
   - Câu trả lời đúng (4.200 đồng/kWh, 17:00–20:59), có trích dẫn mục 4.2.
   - Ký hiệu `[s8, s13]` trong văn bản hiện thành chữ thường (xem "Sai lệch so với runbook", mục 3).

## Langfuse

Bỏ qua: không cấu hình Langfuse (quyết định D5 của chủ repo).
