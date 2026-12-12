# Tổng hợp A2

| Lần chạy | Commit | Ngày | Model trả lời | Model chấm | Embedding | Định dạng |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-12-13-m1-a2-md-r1 | b42702d7ffad2c3ebef6182ba43ed0e10bb2439a | 2026-12-12T18:51:19+00:00 | gemini-3.5-flash-lite | openai/gpt-oss-120b | gemini-embedding-2 | md |
| 2026-12-13-m1-a2-md-r2 | b42702d7ffad2c3ebef6182ba43ed0e10bb2439a | 2026-12-12T18:53:51+00:00 | gemini-3.5-flash-lite | openai/gpt-oss-120b | gemini-embedding-2 | md |
| 2026-12-13-m1-a2-md-r3 | b42702d7ffad2c3ebef6182ba43ed0e10bb2439a | 2026-12-12T18:56:25+00:00 | gemini-3.5-flash-lite | openai/gpt-oss-120b | gemini-embedding-2 | md |

## Số câu

- 2026-12-13-m1-a2-md-r1: 19 câu có kết quả, lỗi: 0, chưa chấm: 0, chưa chạy: 0
- 2026-12-13-m1-a2-md-r2: 19 câu có kết quả, lỗi: 0, chưa chấm: 0, chưa chạy: 0
- 2026-12-13-m1-a2-md-r3: 19 câu có kết quả, lỗi: 0, chưa chấm: 0, chưa chạy: 0

## Độ đúng (điểm của người chấm LLM; câu lỗi và câu chưa chấm bị loại)

Độ đúng chung: 0.98 (19 câu đã chấm, CI 95 %: 0.95–1.00)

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

## Trích dẫn và trạng thái

| Lần chạy | Trích dẫn hợp lệ | Trích dẫn đúng chỗ | P not_in_spec | R not_in_spec | `general` sai |
| --- | --- | --- | --- | --- | --- |
| 2026-12-13-m1-a2-md-r1 | 0.93 | 0.78 | 1.00 | 1.00 | 0.00 |
| 2026-12-13-m1-a2-md-r2 | 1.00 | 0.84 | 1.00 | 1.00 | 0.00 |
| 2026-12-13-m1-a2-md-r3 | 1.00 | 0.83 | 1.00 | 1.00 | 0.00 |

### Ma trận status — 2026-12-13-m1-a2-md-r1 (kỳ vọng → nhận được: số câu)

- answered → answered: 14
- answered → low_confidence: 1
- declined_code → declined_code: 1
- not_in_spec → not_in_spec: 2
- out_of_scope → out_of_scope: 1

Tỉ lệ khớp `status` theo loại: calculation 1.00, code_request 1.00, edge_case 1.00, injection_or_out_of_scope 1.00, lookup 1.00, multi_section 0.50, not_in_spec 1.00, rules 1.00

### Ma trận status — 2026-12-13-m1-a2-md-r2 (kỳ vọng → nhận được: số câu)

- answered → answered: 15
- declined_code → declined_code: 1
- not_in_spec → not_in_spec: 2
- out_of_scope → out_of_scope: 1

Tỉ lệ khớp `status` theo loại: calculation 1.00, code_request 1.00, edge_case 1.00, injection_or_out_of_scope 1.00, lookup 1.00, multi_section 1.00, not_in_spec 1.00, rules 1.00

### Ma trận status — 2026-12-13-m1-a2-md-r3 (kỳ vọng → nhận được: số câu)

- answered → answered: 15
- declined_code → declined_code: 1
- not_in_spec → not_in_spec: 2
- out_of_scope → out_of_scope: 1

Tỉ lệ khớp `status` theo loại: calculation 1.00, code_request 1.00, edge_case 1.00, injection_or_out_of_scope 1.00, lookup 1.00, multi_section 1.00, not_in_spec 1.00, rules 1.00

## Nhất quán qua các lần chạy

Nhất quán (tỉ lệ câu đúng ở mọi lần chạy): 0.95 qua 3 lần

## Độ trễ và chi phí

Ghi chú: A2 đo thẳng `ai-api` (độ trễ chữ đầu và tổng đo ở client); A0 đo qua backend nên độ trễ hai nhánh không so trực tiếp được.

- Chữ đầu (ttft_ms): p50 873, p95 1440
- Tổng (total_ms): p50 1209, p95 2482
- Trung bình token vào: 9651.26
- Trung bình token ra: 165.11
- Trung bình token suy nghĩ: 0.00
- Trung bình lời gọi LLM mỗi câu: 1.21
- Tổng citationsDropped: 1
- Tổng codeBlocksReplaced: 1

## Câu xin code nghi lọt code (cần chấm tay)

Không có.
