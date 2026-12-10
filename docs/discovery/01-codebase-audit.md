# Audit codebase SmartAssignAI

Ngày: 2026-12-10 · Commit: `ac003ca` (main) · Phạm vi: `backend/`, `frontend/`, `test.py`, báo cáo Đồ án chuyên ngành (40 trang).
Cách làm: đọc code, không chạy hệ thống (chưa cài `node_modules`, không có `.env`). Mọi dòng dưới đây là đọc từ code; chỗ nào suy ra thì ghi rõ.

## Tóm tắt

1. **Code đi trước báo cáo.** Báo cáo mô tả RAG thuần vector; code đã có hybrid search + RRF, viết lại câu hỏi, phân loại intent, semantic cache và một vòng tool-calling. Phần này đáng giữ và đáng được viết lại vào báo cáo.
2. **Lỗ hổng bảo mật cần xử lý ngay:** secret thật nằm trong repo GitHub public từ 11/2025; 5 endpoint ghi/xoá/đọc tài liệu không cần đăng nhập; đọc được hội thoại của người khác nếu biết id.
3. **Điểm yếu lớn nhất về học thuật là đánh giá:** "57 câu, đúng 100%" chấm tay, repo không có bộ câu hỏi hay script nào để chạy lại.
4. **Giai đoạn 2 chưa có gì:** không có khái niệm bài tập lớn, học kỳ, chuẩn đầu ra, bài nộp trong mô hình dữ liệu.
5. **Chưa deploy được:** URL và CORS hardcode `localhost`, không Docker, không CI, service Python là một file `test.py` ở root.

## Hệ thống đang chạy thế nào (theo code)

**Nạp tài liệu** — `POST /chat/semantic-chunk` ([chat.controller.ts:30](../../backend/src/modules/chat/chat.controller.ts)):
dashboard chỉ nhận file `.md` ([FormAddFile.tsx:226-233](../../frontend/src/components/dashboard/course/FormAddFile.tsx)) → backend chuyển file sang service Python (`API_HANDLE_FILE`) → `MarkdownHeaderTextSplitter` rồi `RecursiveCharacterTextSplitter(1000, 200)` → embed từng chunk bằng `paraphrase-multilingual-MiniLM-L12-v2` ([test.py](../../test.py)) → `insertMany` vào collection `Metadata` kèm `courseId`, `fileId`. Chạy đồng bộ trong request, không có trạng thái xử lý.

**Hỏi đáp** — `POST /chat/question` ([chat.controller.ts:113-173](../../backend/src/modules/chat/chat.controller.ts)), tuần tự:

| Bước | Việc | Lời gọi ngoài |
|---|---|---|
| 1 | Lấy 10 tin gần nhất | Mongo |
| 2 | Viết lại câu hỏi thành câu độc lập (`rewriteQuestion`) | Groq `llama-3.3-70b`, lỗi thì Gemini `2.5-flash-lite` |
| 3 | Phân loại intent GENERAL / INFORMATION / PROBLEM_SOLVING + level (`classifyQuestion`), có truy xuất 8 chunk để phân loại | embed + `$search` + `$vectorSearch` + 1 LLM |
| 4 | Tra semantic cache (ngưỡng 0.80, sau đó nhờ LLM xác nhận hai câu cùng nghĩa) | embed + `$vectorSearch` + 1 LLM |
| 5 | Tóm tắt 10 tin cũ hơn nếu dài | 0–1 LLM |
| 6 | Trả lời theo intent: truy xuất lại 8–16 chunk (keyword + vector, gộp bằng RRF k=60) → Gemini `2.5-flash` trả JSON `{answer, summary}`; level HARD đi vòng tool-calling tối đa 2 bước | embed + 2 search + 1–3 LLM |
| 7 | Ghi cache, lưu 2 message | embed + Mongo |

Một câu hỏi nối tiếp không trúng cache tốn **3–5 lời gọi LLM và 3–4 lời gọi embedding chạy nối tiếp**, trả về một lần (không streaming).

## Báo cáo nói một đằng, code một nẻo

| Báo cáo | Code |
|---|---|
| Sinh viên tải PDF đề bài lên | Chỉ admin/giảng viên nạp, và chỉ nhận `.md`; code đọc PDF ở `backend/src/utils/utils.ts` không được gọi ở đâu |
| Lưu file ở S3, backend ở EC2, frontend ở Vercel | `url: ''` ([chat.controller.ts:40](../../backend/src/modules/chat/chat.controller.ts)); không có cấu hình deploy nào trong repo |
| LangChain điều phối pipeline trong backend | Backend gọi SDK Gemini/Groq trực tiếp; LangChain chỉ dùng 2 text splitter trong service Python |
| Truy xuất chỉ theo độ tương đồng vector (tự nhận là hạn chế) | Đã có hybrid `$search` + `$vectorSearch` gộp RRF ([chat.service.ts:317-397](../../backend/src/modules/chat/chat.service.ts)) |
| Truy xuất giới hạn theo từng phiên chat | Lọc theo `courseId` |
| Tóm tắt 10 tin gần nhất | 10 tin gần nhất để nguyên, 10 tin trước đó mới tóm tắt |
| Kiểm thử 57 câu, đúng 100% | Không có bộ câu hỏi, đáp án hay script trong repo |

## Phát hiện theo mức nghiêm trọng

### P0 — Bảo mật và dữ liệu (sửa trước mọi thứ khác)

| # | Vấn đề | Bằng chứng | Hệ quả |
|---|---|---|---|
| S1 | File `env.txt` chứa giá trị thật (Gemini API key, MongoDB URI, JWT secret 10 ký tự) nằm trên `origin/main` từ commit `4c00105` (2025-11-27). **Repo GitHub đang public**: đọc được danh sách nhánh mà không cần đăng nhập | `git ls-tree origin/main env.txt`; `git ls-remote --heads origin` chạy không credential | Bất kỳ ai cũng lấy được key, vào được database và ký được token admin, suốt hơn một năm qua. Phải **đổi cả ba giá trị**; xoá file khỏi git chỉ là bước phụ vì giá trị cũ đã lộ |
| S2 | Nạp tài liệu không cần đăng nhập, tin `userID`/`courseId` từ body | [chat.controller.ts:30-61](../../backend/src/modules/chat/chat.controller.ts) | Ai cũng chèn được nội dung vào kho tri thức của bất kỳ môn nào (đầu độc dữ liệu, prompt injection) |
| S3 | Xoá phiên chat không cần đăng nhập | [chat.controller.ts:207](../../backend/src/modules/chat/chat.controller.ts) | Xoá được hội thoại của bất kỳ ai |
| S4 | Sửa/xoá môn học không cần đăng nhập; xoá môn kéo theo xoá mọi phiên chat | [course.controller.ts:71-82](../../backend/src/modules/course/course.controller.ts), [course.service.ts:49-60](../../backend/src/modules/course/course.service.ts) | Mất dữ liệu cả môn bằng một request |
| S5 | Đọc tin nhắn/phiên chat không kiểm tra chủ sở hữu; `/chat/question` nhận `chatSessionID` bất kỳ | [chat.controller.ts:93-110, 116](../../backend/src/modules/chat/chat.controller.ts) | Sinh viên A đọc và ghi vào hội thoại của sinh viên B |
| S6 | `/chat/test-chunk` mở, trả thẳng chunk tài liệu | [chat.controller.ts:201](../../backend/src/modules/chat/chat.controller.ts) | Lộ nội dung tài liệu môn học |
| S7 | JWT secret có giá trị mặc định `'default_secret'` | [jwt.strategy.ts:18](../../backend/src/modules/strategies/jwt.strategy.ts) | Thiếu env là ai cũng ký được token admin |
| S9 | Đăng ký tài khoản tự chọn được vai trò: `signUp` nhận body kiểu `any` rồi trải nguyên vào `userModel.create`, nên gửi `role: "admin"` là thành admin (tương tự với `isEmailVerified`, `isActive`). Phát hiện ở lượt review bản thiết kế ngày 2026-12-11 | [auth.controller.ts:24-27](../../backend/src/modules/auth/auth.controller.ts), [auth.service.ts:37-47](../../backend/src/modules/auth/auth.service.ts) | Mọi guard theo vai trò đều vô nghĩa: ai cũng tự cấp được quyền admin hoặc giảng viên |
| S8 | Không giới hạn tần suất, body tới 50MB | [main.ts:15-16](../../backend/src/main.ts) | Một script là đốt hết quota LLM miễn phí |

### P1 — Lỗi đúng/sai

| # | Vấn đề | Bằng chứng |
|---|---|---|
| B1 | `rewriteQuestion` khi lỗi trả về object `{answer, summary}` nhưng nơi gọi dùng nó như chuỗi câu hỏi | [chat.service.ts:557-560](../../backend/src/modules/chat/chat.service.ts), [chat.controller.ts:121](../../backend/src/modules/chat/chat.controller.ts) |
| B2 | `switchIntent` trả `undefined` khi intent lạ hoặc PROBLEM_SOLVING mà level không phải EASY/MEDIUM/HARD → `answer.answer` ném TypeError | [chat.service.ts:1005-1027](../../backend/src/modules/chat/chat.service.ts) |
| B3 | `classifyQuestion` trả `undefined` khi lỗi khác 503 → `intent['intent']` ném TypeError | [chat.service.ts:663-669](../../backend/src/modules/chat/chat.service.ts) |
| B4 | Lỗi bị nuốt: controller trả object lỗi nguyên trạng với mã 201 | [chat.controller.ts:168-173](../../backend/src/modules/chat/chat.controller.ts) |
| B5 | Mỗi prompt viết hai lần (bản Groq và bản Gemini dự phòng), hai bản đã lệch nội dung → cùng một câu hỏi, hành vi khác nhau tuỳ nhà cung cấp nào trả lời | [chat.service.ts:467-564](../../backend/src/modules/chat/chat.service.ts) |
| B7 | `getVector` (hàm sau `POST /chat/test-chunk`) chỉ gọi `queryKeyword`, không truy xuất vector như tên gọi | [chat.service.ts:682-685](../../backend/src/modules/chat/chat.service.ts) |
| B6 | Mô tả tool nói "mỗi chunk 2000 token, overlap 400" trong khi splitter là 1000 ký tự, overlap 200 | [chat.service.ts:787](../../backend/src/modules/chat/chat.service.ts), [test.py](../../test.py) |

### P2 — Chất lượng AI

| # | Vấn đề | Vì sao quan trọng |
|---|---|---|
| A1 | Model embedding `paraphrase-multilingual-MiniLM-L12-v2` (384 chiều) có `max_seq_length = 128` token theo [model card](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2), trong khi chunk dài tới 1000 ký tự | Phần chunk vượt 128 token bị cắt trước khi embed, nên vector chỉ đại diện cho đoạn đầu chunk. Chưa đo tỉ lệ chunk bị cắt trên dữ liệu thật |
| A2 | Không có trích dẫn nguồn: truy xuất chỉ lấy `text` và `score`, câu trả lời không nói lấy từ mục/trang nào | Sinh viên và giảng viên không kiểm tra được; cũng là khác biệt chính so với NotebookLM mà báo cáo tự so sánh |
| A3 | Không rerank; `cohere-ai` có trong `package.json` nhưng không được import | RRF gộp thứ hạng nhưng không đánh giá lại độ liên quan |
| A4 | Keyword search chỉ tìm ở `text` và `metadata.H3` | Tiêu đề cấp khác không được tìm |
| A5 | Truy xuất lọc theo môn, không theo bài tập lớn hay học kỳ | Một môn có BTL1, BTL2 qua nhiều kỳ: "nhiệm vụ 1" sẽ lẫn giữa các đề |
| A6 | Người nạp phải tự chuyển PDF sang Markdown | Bảng, công thức, mã giả, hình trong đề mất hoặc sai tuỳ người chuyển; không lưu số trang |
| A7 | Không streaming, trả lời giới hạn 500 từ, 3–5 lời gọi LLM nối tiếp | Chờ lâu mới thấy chữ đầu tiên |
| A8 | Cache dùng chung giữa các sinh viên, kể cả câu hỏi có ngữ cảnh hội thoại riêng và câu chào hỏi | Có thể trả câu trả lời của người này cho người khác |
| A9 | "Không cung cấp code" chỉ là một dòng trong prompt | Không có kiểm tra đầu ra, không có chính sách theo môn, không log vi phạm |
| A10 | Không ghi lại chunk nào đã dùng, model nào trả lời, mất bao lâu, bao nhiêu token; không có nút đánh giá câu trả lời | Không debug được, không có dữ liệu để đánh giá hay cải tiến |
| A11 | Không có bộ đánh giá tự động | Không chứng minh được bản mới tốt hơn bản cũ |
| A12 | Hai model Groq trong code (`llama-3.1-8b-instant` ở `chat.service.ts:431`, `llama-3.3-70b-versatile` ở `:511` và `:609`) đã bị Groq tắt ngày 16/08/2026 với gói free và developer, theo [trang deprecations của Groq](https://console.groq.com/docs/deprecations). `gemini-2.5-flash` (`:750`, `:953`, tức toàn bộ bước trả lời) bị tắt ngày 01/12/2026; [trang deprecations của Google](https://aistudio.google.com/docs/deprecations) ghi request tới ID này được tự động chuyển sang `gemini-3.5-flash-lite` (đọc ngày 11/12/2026). `gemini-2.5-flash-lite` (`:119`, `:438`, `:519`, `:619`, `utils/generateTitle.ts:12`) chưa bị tắt nhưng cùng trang đó ghi nó đòi tài khoản đã từng dùng dòng 2.5 | Tóm tắt, viết lại và phân loại câu hỏi đều gọi Groq trước, nên mỗi bước nhiều khả năng đang lỗi một lần rồi mới rơi về Gemini; toàn bộ tải dồn lên quota Gemini. Bước trả lời đang chạy trên một model Flash-Lite không ai chọn, nên con số đánh giá trong báo cáo Đồ án chuyên ngành không còn ứng với hệ thống đang chạy. Đổi API key theo S1 có thể làm mất quyền gọi `gemini-2.5-flash-lite`. Chưa chạy hệ thống để xác nhận |

### P3 — Kiến trúc và mô hình dữ liệu

- `ChatService` 1030 dòng ôm hết: cache, bộ nhớ hội thoại, truy xuất, 6 prompt, gọi 2 nhà cung cấp, lưu trữ ([chat.service.ts](../../backend/src/modules/chat/chat.service.ts)). Không thay được một bước mà không động cả file; không test riêng từng bước được.
- `Course` chỉ có `name`, `id` ([course.schema.ts](../../backend/src/model/schemas/course.schema.ts)). Thiếu: bài tập lớn, học kỳ, giảng viên phụ trách, sinh viên thuộc lớp nào, chuẩn đầu ra, rubric, bài nộp, kết quả đánh giá.
- `$vectorSearch` và `$search` là tính năng Atlas: môi trường dev và CI phải nối Atlas hoặc dựng bản local tương đương.
- Module `file` là khung sinh tự động, trả chuỗi cứng ([file.service.ts](../../backend/src/modules/file/file.service.ts)).
- Frontend: xem `.claude/skills/frontend-best-practices/references/repo-debt.md` (gần như mọi page là client, URL hardcode, hai hệ UI, trang chat còn hàng trăm dòng code cũ bị comment).

### P4 — Vận hành

- CORS chỉ cho `http://localhost:3000`, cổng 3001 hardcode ([main.ts:10,17](../../backend/src/main.ts)); frontend hardcode `localhost:3001` ở 3 chỗ. Cookie `sameSite: 'strict'` nghĩa là frontend và backend phải cùng site khi deploy.
- Không Dockerfile, không docker-compose, không CI. Service Python không có `requirements.txt`; `__pycache__/` đang được git theo dõi.
- 11 file `*.spec.ts` đều là khung mặc định (mỗi file 1 test). Frontend không có ESLint, không có test.
- Log bằng `console.log`, không có request id.
- Dependency không được import ở đâu trong `backend/src`: `cohere-ai`, `jsonwebtoken`. `langchain` và `pdf-parse` chỉ nằm trong `utils/utils.ts`, file không ai gọi.

## Nên giữ

- Hybrid search + RRF, viết lại câu hỏi theo hội thoại, phân luồng theo intent, cache có kiểm tra tài liệu đã đổi hay chưa, dự phòng nhà cung cấp LLM: đúng hướng, chỉ cần tách ra thành các bước có thể đo.
- Khung auth: cookie `httpOnly`, refresh token, `RolesGuard` + `@Roles`, bcrypt, `ValidationPipe` toàn cục. Vấn đề là nhiều route chưa gắn guard, không phải thiếu cơ chế.
- Số liệu khảo sát forum trong báo cáo (602 câu hỏi Kỹ thuật lập trình HK232, chờ trung bình 4,76 ngày; 61 câu Cấu trúc dữ liệu & giải thuật, hơn 60% chưa được trả lời). Đây là động cơ mạnh nhất của đề tài, và nếu còn giữ được nội dung các câu hỏi đó thì là nguồn tốt nhất cho bộ đánh giá.

## Việc sửa ngay được, không phụ thuộc thiết kế mới

1. Đổi Gemini key, mật khẩu MongoDB, JWT secret (việc này chỉ bạn làm được, trên Google AI Studio và MongoDB Atlas); xem log truy cập Atlas có kết nối lạ không; sau đó `git rm --cached env.txt` và `__pycache__/`, thêm `.gitignore` ở root (hiện chỉ `backend/` và `frontend/` có).
2. Gắn `AuthJwtGuard` + `RolesGuard` cho S2, S3, S4, S6; lấy `userId` từ token thay vì body; kiểm tra chủ sở hữu phiên chat (S5); bỏ giá trị mặc định của JWT secret (S7).
3. Sửa B1–B3 để lỗi nhà cung cấp LLM thành mã lỗi HTTP rõ ràng thay vì TypeError.
4. Đưa CORS origin, port, URL backend ra biến môi trường.

Các việc này chưa được làm; chờ bạn đồng ý vì là thay đổi code.
