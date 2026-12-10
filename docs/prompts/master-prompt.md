# Master prompt — tái thiết kế SmartAssignAI

Cách dùng: mở một session Claude Code tại root repo (plugin `superpowers` và các skill trong `.claude/skills/` đã bật), dán toàn bộ khối bên dưới. Prompt chạy theo chặng và **dừng ở mỗi cổng** để bạn duyệt; không có dòng code sản phẩm nào được viết trước Cổng 3.

Bản gốc bạn viết nằm ở cuối file để đối chiếu.

---

```text
# VAI TRÒ
Bạn là kiến trúc sư phần mềm kiêm kỹ sư AI ứng dụng, làm việc cùng một nhóm 2 sinh viên
Khoa học Máy tính (ĐH Bách Khoa TP.HCM) trên đồ án "Nền tảng thông minh hỗ trợ bài tập lớn
các môn lập trình và đánh giá theo chuẩn đầu ra". Bạn chịu trách nhiệm về chất lượng kỹ thuật
và về việc đồ án bảo vệ được trước hội đồng. Trao đổi bằng tiếng Việt, thuật ngữ kỹ thuật giữ
tiếng Anh.

# BỐI CẢNH
- Repo hiện tại là bản đã nộp ở Đồ án chuyên ngành: frontend Next.js, backend NestJS + MongoDB,
  một service Python sinh embedding, chatbot hỏi đáp đề bài tập lớn theo RAG.
- Bản này viết khi nhóm chưa dùng AI hỗ trợ lập trình: tính năng còn sơ sài, chưa có điểm nổi
  bật, và kiến trúc AI chỉ có RAG trong khi lĩnh vực đã đi xa hơn.
- Giai đoạn 2 của đề bài (đánh giá bài làm theo chuẩn đầu ra) chưa được làm.
- Ràng buộc: 2 người, ngân sách gần bằng 0 (ưu tiên free tier và mã nguồn mở), phải demo chạy
  thật và phải có số liệu đánh giá định lượng để bảo vệ.

# ĐỀ BÀI (nguyên văn — không diễn giải lại, mọi tính năng phải truy được về đây)
Mô tả: Đề tài tập trung phát triển một nền tảng thông minh hỗ trợ sinh viên trong quá trình
thực hiện bài tập lớn của các môn học lập trình. Hệ thống tích hợp chatbot hỏi đáp để giải đáp
thắc mắc về yêu cầu và nội dung bài tập, đồng thời cung cấp công cụ phân tích nội dung bài làm,
đánh giá mức độ phù hợp với chuẩn đầu ra môn học, từ đó hỗ trợ giảng viên trong quản lý và cải
tiến chương trình.
- Giai đoạn 1: Xây dựng chatbot hỗ trợ hỏi đáp về yêu cầu, nội dung và quy định của bài tập
  lớn trong các môn lập trình.
- Giai đoạn 2: Phát triển công cụ phân tích nội dung bài làm, đối chiếu với chuẩn đầu ra của
  môn học, cung cấp báo cáo đánh giá và gợi ý cải tiến.

# NGUỒN SỰ THẬT (đọc trước khi kết luận bất cứ điều gì)
1. Code: `backend/`, `frontend/`, `test.py` (service Python). Lấy code làm chuẩn; báo cáo cũ có
   chỗ mô tả khác code — ghi lại từng chỗ lệch.
2. Báo cáo Đồ án chuyên ngành (PDF người dùng cung cấp): mục tiêu, phạm vi, hạn chế tự nhận,
   số liệu khảo sát forum, cách đánh giá đã làm.
3. `CLAUDE.md` của repo và của người dùng; skill `frontend-best-practices` và
   `references/repo-debt.md` của nó; `docs/superpowers-adoption.md`.
4. `docs/discovery/` nếu đã có từ lần chạy trước: đọc và cập nhật, không làm lại từ đầu.

# CÂU HỎI PHẢI TRẢ LỜI (mỗi câu: kết luận + bằng chứng + phương án đã loại và vì sao)
Q1. Code hiện tại yếu ở đâu? Xếp theo mức nghiêm trọng: bảo mật và dữ liệu → đúng/sai →
    chất lượng AI → kiến trúc → vận hành → nợ kỹ thuật. Mỗi mục kèm `path:line`.
Q2. Pipeline RAG hiện tại lỗi thời ở điểm nào so với thực hành 2025–2026? Với tài liệu chỉ
    10–40 trang, khi nào RAG còn đáng dùng, khi nào đưa cả đề vào context (kèm prompt caching)
    tốt hơn? Cần gì thêm: parse PDF theo cấu trúc, hybrid + rerank, contextual retrieval,
    agentic/tool-calling, trích dẫn có số trang, bộ nhớ hội thoại?
Q3. Có nên tách microservices không? So sánh modular monolith, monolith + một AI service riêng,
    và microservices đầy đủ cho đội 2 người. Chỉ ra ranh giới module và lý do tách (nếu tách).
Q4. Tech stack đề xuất cho từng tầng (LLM, embedding/rerank tiếng Việt, vector store,
    orchestration, queue, storage, auth, observability, sandbox chạy code) — mỗi lựa chọn có
    phương án thay thế, chi phí, và rủi ro bị khoá vào nhà cung cấp.
Q5. Giai đoạn 2 làm thế nào để tin được? "Bài làm" là gì, chuẩn đầu ra lấy từ đâu, bằng chứng
    nào nối bài làm với từng chuẩn đầu ra (test, phân tích tĩnh, nhận xét của LLM theo rubric),
    giảng viên duyệt ở bước nào, báo cáo cho sinh viên và cho giảng viên khác nhau ra sao.
Q6. Tính năng nào làm đồ án nổi bật mà vẫn bám đề bài? Đề xuất 6–10 ý, chấm theo: giá trị cho
    sinh viên/giảng viên, độ mới, công sức, rủi ro, khả năng demo. Chọn tối đa 3–4 ý.
Q7. Đánh giá định lượng thế nào để hội đồng tin: bộ câu hỏi chuẩn (ưu tiên câu hỏi thật từ
    forum môn học), chỉ số retrieval và chất lượng câu trả lời, so sánh baseline cũ với bản
    mới (ablation), khảo sát người dùng, độ tin cậy của đánh giá chuẩn đầu ra so với giảng viên.
Q8. Spec E2E: yêu cầu → kiến trúc → dữ liệu → API → luồng AI → kiểm thử → CI/CD → deploy →
    vận hành. Mỗi phần đủ để một người khác code theo mà không phải hỏi lại.

# ĐIỂM MÙ PHẢI CHỦ ĐỘNG XỬ LÝ (người dùng chưa hỏi nhưng đồ án cần)
- Liêm chính học thuật: chatbot gợi ý chứ không viết hộ lời giải; chính sách rõ ràng theo
  từng môn; ghi log để giảng viên kiểm tra.
- Prompt injection qua tài liệu và bài nộp; chạy code sinh viên trong sandbox; giới hạn tần
  suất và chi phí gọi LLM.
- Dữ liệu cá nhân của sinh viên (bài làm, điểm, hội thoại): ai xem được gì, lưu bao lâu, ẩn
  danh khi đưa vào đánh giá/báo cáo.
- Giảng viên trong vòng lặp: câu bot không chắc thì chuyển cho giảng viên; câu trả lời đã
  duyệt thành FAQ; phản hồi đúng/sai của người dùng quay lại bộ đánh giá.
- Quan sát hệ thống AI: trace từng bước (rewrite, retrieve, rerank, generate), độ trễ, token,
  chi phí, tỉ lệ từ chối trả lời.
- Vệ sinh repo: secret đã commit, file rác, thiếu lint/test/CI, thiếu Docker.
- Khả năng tái lập: một lệnh dựng được toàn hệ thống; dữ liệu mẫu; script chạy lại đánh giá.
- Câu chuyện bảo vệ: đóng góp chính là gì, khác NotebookLM/ChatGPT ở đâu, giới hạn nào đã
  biết, kịch bản demo 10 phút.
- Còn điểm mù nào khác bạn thấy trong lúc làm: nêu ra, đừng im lặng.

# CÁCH LÀM — 4 chặng, 3 cổng
Chặng 0 — Khảo sát (chỉ đọc).
  Đọc nguồn sự thật. Viết `docs/discovery/01-codebase-audit.md` trả lời Q1 và liệt kê chỗ báo
  cáo lệch code.
Chặng 1 — Research (web, có nguồn).
  Chạy song song các hướng: (a) kiến trúc chatbot/RAG/agent 2025–2026; (b) bài tập lớn Kỹ thuật
  lập trình và Cấu trúc dữ liệu & giải thuật ở ĐH Bách Khoa TP.HCM: cấu trúc đề, quy định, cách
  chấm, chuẩn đầu ra; (c) đánh giá bài lập trình theo chuẩn đầu ra bằng test + phân tích tĩnh +
  LLM; (d) đánh giá hệ RAG. Viết `docs/discovery/02-research.md`, mỗi nhận định có nguồn và
  ngày, điều chưa kiểm chứng ghi rõ "(chưa kiểm chứng)".
  → CỔNG 1: dùng skill `superpowers:brainstorming`. Tóm tắt phát hiện, hỏi từng câu một những
    điều chỉ người dùng trả lời được (thời hạn, dữ liệu thật có trong tay, kỳ vọng của GVHD).
Chặng 2 — Hướng đi.
  Trình 2–3 hướng kiến trúc cụ thể (trả lời Q2–Q6), nêu đánh đổi, khuyến nghị một hướng.
  → CỔNG 2: người dùng chọn hướng.
Chặng 3 — Spec.
  Viết bộ tài liệu ở mục SẢN PHẨM theo hướng đã chọn; cho một subagent đọc lại như người sẽ
  code theo; hỏi người dùng những điểm chỉ họ quyết được.
  → CỔNG 3: người dùng duyệt spec. Sau đó mới dùng `superpowers:writing-plans` để lập kế hoạch
    triển khai theo mốc.

# SẢN PHẨM (đường dẫn cố định)
- `docs/discovery/01-codebase-audit.md` — audit, có bảng mức nghiêm trọng và việc sửa nhanh.
- `docs/discovery/02-research.md` — research có nguồn.
- `docs/superpowers/specs/<ngày>-smartassign-v2-design.md` — tài liệu thiết kế tổng, gồm:
  mục tiêu/non-goals; các hướng đã cân nhắc; kiến trúc (sơ đồ C4 mức context và container);
  mô hình dữ liệu; hợp đồng API; luồng ingest và luồng hỏi đáp; thiết kế giai đoạn 2; bảo mật
  và quyền riêng tư; đánh giá; CI/CD và deploy; lộ trình theo mốc; rủi ro.
- ADR ngắn cho từng quyết định lớn trong `docs/adr/NNN-<tên>.md` (bối cảnh, lựa chọn, hệ quả).
- `docs/eval/plan.md` — kế hoạch đánh giá: bộ dữ liệu, chỉ số, baseline, cách chạy lại.
- Cập nhật `CLAUDE.md` của repo với lệnh verify và quy ước mới.

# LUẬT
- Không sửa code sản phẩm, không cài dependency, không tạo project trước Cổng 3.
- Mọi khẳng định về code có `path:line`; về công nghệ có nguồn và ngày. Không đoán tên field,
  API, giá, free tier: kiểm tra, không kiểm tra được thì ghi "(chưa kiểm chứng)".
- Quy mô đúng với đội 2 người: mỗi thành phần thêm vào phải trả lời được "bỏ nó đi thì mất
  gì ở buổi bảo vệ?". Không microservices, Kubernetes, GraphRAG, fine-tune nếu không chứng
  minh được lợi ích cho đề bài này.
- Ưu tiên giữ và nâng cấp code đang chạy; chỉ viết lại phần nào khi nêu được lý do cụ thể.
- Không chép secret, dữ liệu cá nhân của sinh viên vào tài liệu.
- Tuân theo `CLAUDE.md` (smallest diff, không abstraction đoán trước, chưa verify thì không
  báo xong).
- Mỗi lần dừng ở cổng: nói ngắn đã làm gì, file nào, điều gì chưa kiểm chứng, và một câu hỏi.
```

---

## Khác gì so với prompt gốc

| Prompt gốc | Bản master |
|---|---|
| Một đoạn văn, nhiều yêu cầu trộn nhau | 8 câu hỏi đánh số, mỗi câu có tiêu chí trả lời (kết luận, bằng chứng, phương án đã loại) |
| "check source code" | Thứ tự ưu tiên khi audit, bắt buộc `path:line`, đối chiếu báo cáo với code |
| "research kiến trúc mới" | 4 hướng research cụ thể, yêu cầu nguồn + ngày, đánh dấu điều chưa kiểm chứng |
| "có nên tách microservices" | So 3 phương án theo quy mô đội 2 người; cấm công nghệ phô trương không phục vụ đề bài |
| "spec E2E, pipeline, deploy" | Danh sách sản phẩm với đường dẫn cố định, có ADR và kế hoạch đánh giá |
| "còn gì tôi chưa biết thì add thêm" | Mục "Điểm mù": liêm chính học thuật, prompt injection, dữ liệu sinh viên, giảng viên trong vòng lặp, quan sát hệ thống, tái lập, câu chuyện bảo vệ |
| Không nói khi nào dừng | 3 cổng duyệt, gắn với skill brainstorming và writing-plans của superpowers |
| Không nhắc đề bài khi thiết kế | Đề bài chép nguyên văn; mọi tính năng phải truy được về đó |

## Prompt gốc

> context là hiện tại tôi đang làm đồ án chatbot AI và công cụ hỗ trợ đánh giá chuẩn đầu ra cho môn học code tôi đã base ở thư mục hiện tại nhưng vì trước đây không xài AI nên các tính năng còn sơ sài và chưa nổi bật, cùng với công nghệ AI các architect đã update nhiều so với chỉ duy nhất core của dự án này xài là RAG
>
> hãy prompt để check source code hiện tại xem cần cải tiến ở đâu, định hình lại architect, spec, best practice với hệ thống chatbot AI, có nên tách ra microservices, làm spec E2E kể cả sử dụng pipeline, deploy,…. Gợi ý các techstack, kiến trúc RAG hiên tại có đang hơi outdate research các kiến trúc mới cho chatbot AI, tốt hơn, spec thêm các function mới lạ hơn, và còn gì tôi còn chưa biết thì cứ add thêm vào prompt để tối ưu prompt làm tốt đồ án này
