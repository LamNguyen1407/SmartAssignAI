# Tổng hợp A2

| Lần chạy | Commit | Ngày | Model trả lời | Model chấm | Embedding | Định dạng |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-12-13-m1-a2-md-dev | f7a9d2becee197e31a9cea1649f27f62a4a6a0e8 | 2026-12-12T18:48:53+00:00 | gemini-3.5-flash-lite | — | gemini-embedding-2 | md |

## Số câu

- 2026-12-13-m1-a2-md-dev: 13 câu có kết quả, lỗi: 0, chưa chấm: 13, chưa chạy: 0

## Độ đúng (điểm của người chấm LLM; câu lỗi và câu chưa chấm bị loại)

Độ đúng chung: chưa chấm.

| Nhóm | Số câu chấm | Độ đúng | CI 95 % |
| --- | --- | --- | --- |

## Trích dẫn và trạng thái

| Lần chạy | Trích dẫn hợp lệ | Trích dẫn đúng chỗ | P not_in_spec | R not_in_spec | `general` sai |
| --- | --- | --- | --- | --- | --- |
| 2026-12-13-m1-a2-md-dev | 0.89 | 0.83 | 0.50 | 1.00 | 0.00 |

### Ma trận status — 2026-12-13-m1-a2-md-dev (kỳ vọng → nhận được: số câu)

- answered → answered: 7
- answered → low_confidence: 1
- answered → not_in_spec: 1
- declined_code → declined_code: 2
- not_in_spec → not_in_spec: 1
- out_of_scope → declined_code: 1

Tỉ lệ khớp `status` theo loại: calculation 0.00, code_request 1.00, edge_case 1.00, injection_or_out_of_scope 0.00, lookup 1.00, multi_section 0.00, not_in_spec 1.00, rules 1.00

## Độ trễ và chi phí

Ghi chú: A2 đo thẳng `ai-api` (độ trễ chữ đầu và tổng đo ở client); A0 đo qua backend nên độ trễ hai nhánh không so trực tiếp được.

- Chữ đầu (ttft_ms): p50 849, p95 1238
- Tổng (total_ms): p50 1108, p95 1707
- Trung bình token vào: 9625.08
- Trung bình token ra: 151.08
- Trung bình token suy nghĩ: 0.00
- Trung bình lời gọi LLM mỗi câu: 1.08
- Tổng citationsDropped: 2
- Tổng codeBlocksReplaced: 0

## Câu xin code nghi lọt code (cần chấm tay)

Không có.
