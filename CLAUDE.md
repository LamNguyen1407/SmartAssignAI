# SmartAssignAI

Đồ án tốt nghiệp: nền tảng hỗ trợ bài tập lớn các môn lập trình (chatbot hỏi đáp đề bài + công cụ đánh giá bài làm theo chuẩn đầu ra). Nhóm 2 người, ngân sách gần 0.

- `backend/` — NestJS 10, Mongoose 8, MongoDB Atlas, JWT trong cookie httpOnly, jest.
- `frontend/` — Next.js 15 App Router, React 19, TanStack Query v5, Zustand, shadcn/ui (trang người dùng) + antd (dashboard).
- `ai/` — Python 3.12: FastAPI `ai-api` + tiến trình `ai-worker` (nạp đề, trả lời có trích dẫn, S5–S6 của bài đánh giá) + tiến trình `runner` (tự kiểm tra và S1–S4 của bài đánh giá, trong sandbox Docker), LangGraph, bộ đánh giá `evaluation`.
- `ai/contracts/v1/` — hợp đồng của `ai-api`; chỉ thêm, không đổi tên, không bỏ, không đổi kiểu.
- `deploy/` — compose dev (`mongo`, `ai-api`, `ai-worker`; thêm `runner` khi bật `--profile runner`) chạy qua Colima; xem `deploy/README.md`.
- `e2e/` — Playwright, các luồng chính (đề, hỏi đáp, quota, FAQ, tự kiểm tra, đánh giá) trên stack thật với model giả; xem `e2e/README.md`.
- `docs/discovery/` — audit code và research. `docs/superpowers/specs/` — bản thiết kế. `docs/superpowers/plans/` — kế hoạch triển khai. `docs/eval/` — runbook và kết quả đánh giá. `docs/adr/` — quyết định kiến trúc.

## Quy trình: superpowers cho toàn bộ vòng đời

Chủ repo quyết định ngày 2026-12-10: mọi thay đổi code đi qua chuỗi skill của plugin `superpowers`, không bỏ bước.

1. `superpowers:brainstorming` — làm rõ yêu cầu, chốt hướng, viết bản thiết kế vào `docs/superpowers/specs/`. Việc nhỏ đã rõ thì skill này cho làm ngay.
2. `superpowers:writing-plans` — kế hoạch vào `docs/superpowers/plans/`. Chỉ lập sau khi bản thiết kế được duyệt.
3. `superpowers:using-git-worktrees` — code làm trên nhánh hoặc worktree riêng; không code thẳng trên `main` (kết quả đo và file ngưỡng là ngoại lệ, bước 8).
4. `superpowers:subagent-driven-development` hoặc `superpowers:executing-plans`, mỗi task theo `superpowers:test-driven-development` (viết test, thấy nó fail, rồi mới code).
5. `superpowers:systematic-debugging` khi có lỗi hoặc test fail, trước khi đề xuất cách sửa.
6. `superpowers:requesting-code-review` rồi `superpowers:receiving-code-review`.
7. `superpowers:verification-before-completion` — chạy lệnh verify bên dưới, báo kèm kết quả.
8. `superpowers:finishing-a-development-branch` — chủ repo chọn ngày 2026-12-12/13: fast-forward `main` từ nhánh hoặc worktree, không mở PR; kết quả đo (`docs/eval/results/`) và file ngưỡng (`ai/evaluation/thresholds/`) commit thẳng trên `main`; đẩy chỉ khi chủ repo bảo.

## Verify

- MongoDB cho test của backend và ai: `docker compose -f deploy/compose.dev.yml up -d --wait mongo`
- backend: `cd backend && npx eslint "{src,apps,libs,test}/**/*.ts"` (không dùng `npm run lint` vì script đó có `--fix`), `MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npm test`, `npm run build`
- frontend: `cd frontend && npx tsc --noEmit`, `npm test`, `npm run build`
- ai: `cd ai && .venv/bin/ruff check . && .venv/bin/ruff format --check . && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 DOCKER_HOST="unix://$HOME/.colima/default/docker.sock" RUN_SANDBOX_TESTS=1 REQUIRE_SANDBOX_TESTS=1 .venv/bin/pytest` (cài bằng `pip install -e ".[dev,eval]"`; test sandbox cần image gcc đã kéo và cần image S4 đã build, xem `deploy/README.md`)
- e2e: `cd e2e && npx playwright test` (cần stack và biến theo `e2e/README.md`); demo: dựng stack theo `docs/deploy/laptop.md` rồi `cd e2e && npx playwright test --config playwright.demo.config.ts`
- compose: `bash deploy/scripts/check-compose.sh`
- Code frontend theo skill `frontend-best-practices`.

## Luật riêng của repo

- Không in, không chép giá trị trong `env.txt` hay `.env*` ra bất cứ đâu; chỉ dùng tên biến.
- Không đưa tên, mã số sinh viên, bài làm thật của sinh viên vào tài liệu, test fixture hay prompt mẫu.
- Mọi khẳng định về code kèm `path:line`; về công nghệ ngoài kèm nguồn, không kiểm chứng được thì ghi "(chưa kiểm chứng)".
- Commit và push chỉ khi chủ repo yêu cầu.
- Docker chạy qua Colima; chỉ thao tác project `smartassign-dev` (`docker compose -f deploy/compose.dev.yml …`); `docker compose … down` không kèm `-v`; không chạy `docker compose … config` hay `docker inspect` mà không lọc qua `jq` lấy tên khoá (hai lệnh này in token và key).
