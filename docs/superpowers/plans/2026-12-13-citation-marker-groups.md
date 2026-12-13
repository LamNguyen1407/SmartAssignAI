# Dấu trích dẫn gộp trong câu trả lời — sửa sau lượt đo M1

**Goal:** frontend biến mọi dấu trích dẫn model thực sự viết thành nút `[n]`, không để lộ chữ thô như `[s8, s13]` hay `[ref: s17]`.

**Căn cứ:** lượt đo M1 với Gemini thật (`docs/eval/results/2026-12-13-m1-a2-md-{dev,r1,r2,r3}/results.jsonl`, 166 câu trả lời) có ba dạng: `[s7]` 129 lần, `[ref: s7]` 12 lần, `[s8, s13]` 11 lần. Frontend chỉ nhận `[s7]` (`frontend/src/lib/citations.ts:16`). Dạng `[ref: …]` xuất phát từ chính prompt, vì prompt viết mẫu là "dấu trích dẫn `[ref]`" (`ai/pipelines/answer/instructions.py:15`). Chủ repo chọn sửa ngay trong phiên đóng M1 (2026-12-13).

## Cách làm

| Cách | Được | Mất | Chọn |
|---|---|---|---|
| Sửa parser ở frontend | Hiện đúng cả câu trả lời cũ đã lưu; một file | Model vẫn viết không đồng nhất | ✔ |
| Sửa prompt để model chỉ viết `[s7]` | Văn bản gốc sạch hơn | Số đo M1 không còn khớp với code; câu trả lời cũ vẫn lỗi; model vẫn có thể lệch | Để lại cho lần đo sau |
| Chuẩn hoá ở `ai` trước khi stream | Một chỗ cho mọi client | Phải gom `delta` đang stream; đổi văn bản trả về trong hợp đồng K6 | ✘ |

**Quy tắc mới:** một cặp ngoặc vuông chỉ chứa ref (`[psbf]\d{1,4}`), cách nhau bằng `,` hoặc `;`, có thể mở đầu bằng `ref:`. Mỗi ref có trong `citations` thành một `cite` theo thứ tự viết. Ref không có trong `citations` thì bỏ, như hiện nay. Ngoặc có chữ khác (ví dụ `[s1, x]`) giữ nguyên là chữ.

## Task

| # | Việc | File | Test | Verify |
|---|---|---|---|---|
| T1 | Mở rộng `CITATION_MARKER` và `splitCitationMarkers` theo quy tắc trên | `frontend/src/lib/citations.ts` | Sửa trước, trong `frontend/src/lib/citations.test.ts`: `[s8, s13]` thành 2 `cite`, `[ref: s17]` thành 1 `cite`, `[s8, s99]` chỉ giữ s8, `[s1, x]` giữ nguyên chữ | `cd frontend && npx vitest run src/lib/citations.test.ts` |

## Verify cuối

`cd frontend && npx tsc --noEmit && npm test && npm run build`
