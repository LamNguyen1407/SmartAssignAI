# SmartAssignAI

Đồ án tốt nghiệp: nền tảng hỗ trợ bài tập lớn các môn lập trình (chatbot hỏi đáp đề bài + công cụ đánh giá bài làm theo chuẩn đầu ra). Nhóm 2 người, ngân sách gần 0.

- `backend/` — NestJS 10, Mongoose 8, MongoDB Atlas, JWT trong cookie httpOnly, jest.
- `frontend/` — Next.js 15 App Router, React 19, TanStack Query v5, Zustand, shadcn/ui (trang người dùng) + antd (dashboard).
- `test.py` — service FastAPI sinh chunk và embedding (sẽ được thay bằng `ai/` theo bản thiết kế v2).
- `docs/discovery/` — audit code và research. `docs/superpowers/specs/` — bản thiết kế. `docs/superpowers/plans/` — kế hoạch triển khai.

## Quy trình: superpowers cho toàn bộ vòng đời

Chủ repo quyết định ngày 2026-12-10: mọi thay đổi code đi qua chuỗi skill của plugin `superpowers`, không bỏ bước.

1. `superpowers:brainstorming` — làm rõ yêu cầu, chốt hướng, viết bản thiết kế vào `docs/superpowers/specs/`. Việc nhỏ đã rõ thì skill này cho làm ngay.
2. `superpowers:writing-plans` — kế hoạch vào `docs/superpowers/plans/`. Chỉ lập sau khi bản thiết kế được duyệt.
3. `superpowers:using-git-worktrees` — mỗi mốc hoặc tính năng một nhánh riêng; không code thẳng trên `main`.
4. `superpowers:subagent-driven-development` hoặc `superpowers:executing-plans`, mỗi task theo `superpowers:test-driven-development` (viết test, thấy nó fail, rồi mới code).
5. `superpowers:systematic-debugging` khi có lỗi hoặc test fail, trước khi đề xuất cách sửa.
6. `superpowers:requesting-code-review` rồi `superpowers:receiving-code-review`.
7. `superpowers:verification-before-completion` — chạy lệnh verify bên dưới, báo kèm kết quả.
8. `superpowers:finishing-a-development-branch` — đưa về `main` qua pull request (repo này merge bằng PR).

## Verify

- backend: `cd backend && npx eslint "{src,apps,libs,test}/**/*.ts"` (không dùng `npm run lint` vì script đó có `--fix`), `npm test`, `npm run build`
- frontend: `cd frontend && npx tsc --noEmit`, `npm run build`. Frontend chưa có test runner; cho tới khi có thì kiểm tra thêm bằng UI thật.
- ai: `cd ai && .venv/bin/ruff check . && .venv/bin/ruff format --check . && .venv/bin/pytest`
- Code frontend theo skill `frontend-best-practices`.

## Luật riêng của repo

- Không in, không chép giá trị trong `env.txt` hay `.env*` ra bất cứ đâu; chỉ dùng tên biến.
- Không đưa tên, mã số sinh viên, bài làm thật của sinh viên vào tài liệu, test fixture hay prompt mẫu.
- Mọi khẳng định về code kèm `path:line`; về công nghệ ngoài kèm nguồn, không kiểm chứng được thì ghi "(chưa kiểm chứng)".
- Commit và push chỉ khi chủ repo yêu cầu.
