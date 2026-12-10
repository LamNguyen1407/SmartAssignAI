# Áp dụng Superpowers cho SmartAssignAI — research & đề xuất

Ngày: 2026-12-10 · Nguồn đọc: [obra/superpowers](https://github.com/obra/superpowers) v7.0.2 (MIT), bản trong marketplace chính thức `claude-plugins-official` (pin commit `22f0b46`).
Trạng thái: **đã cài** 2026-12-10, scope project (`.claude/settings.json` → `enabledPlugins`), v7.0.2. Bước 2 ở mục 4 đã làm ngày 2026-12-10: `CLAUDE.md` ở root, nhưng **khác với đề xuất bên dưới**: chủ repo quyết định áp dụng superpowers cho toàn bộ vòng đời, không giới hạn theo loại việc. Bước 3 (làm thử một task) sẽ là mốc M0 của bản thiết kế v2.

## 1. Superpowers là gì
Plugin cho Claude Code gồm 15 skill quy trình + 1 hook `SessionStart`. Hook chèn skill `using-superpowers` vào **mọi** session (startup/clear/compact), skill này buộc agent kiểm tra và gọi skill phù hợp *trước* mọi phản hồi. Luồng chuẩn:

`brainstorming` (hỏi why, chốt design doc) → `writing-plans` (plan task nhỏ, TDD từng bước) → `subagent-driven-development` hoặc `executing-plans` (mỗi task một subagent + review) → `requesting-code-review` → `finishing-a-development-branch`.
Skill hỗ trợ: `test-driven-development`, `systematic-debugging`, `verification-before-completion`, `receiving-code-review`, `dispatching-parallel-agents`, `using-git-worktrees`, `writing-skills`, `diagnosing-superpowers`.

## 2. Đối chiếu với project này

| Skill | Hợp với SmartAssignAI? | Lý do / điều chỉnh |
|---|---|---|
| `verification-before-completion` | **Dùng** | Trùng tinh thần "chưa chạy test/lint/build thì không báo xong". Lệnh verify xem mục 4. |
| `systematic-debugging` | **Dùng** | Bug luồng chat/RAG, refresh token, upload: tìm root cause trước khi sửa. |
| `test-driven-development` | **Dùng có phạm vi** | Backend có jest (`*.spec.ts` cạnh module) → áp dụng ngay. Frontend **chưa có test runner** → Iron Law "không code khi chưa có test fail" không thực hiện được; chỉ áp cho FE sau khi thêm Vitest/Playwright. |
| `brainstorming` | Dùng cho ý tưởng còn mơ hồ | Description "MUST use before any creative work" nên kích hoạt rất thường xuyên. Việc nhỏ đã rõ: nói "làm luôn" để bỏ qua (skill cho phép opt-out). |
| `writing-plans` | Dùng, đổi nơi lưu | Mặc định lưu `docs/superpowers/plans/YYYY-MM-DD-<feature>.md`; giữ được, nhưng nên chốt một chỗ (mục 4). |
| `subagent-driven-development` | Chỉ cho feature lớn (BE + FE) | Chạy liên tục không hỏi giữa chừng, tốn token; vẫn dừng trước push/merge. Feature nhỏ dùng `executing-plans`. |
| `receiving-code-review` | Dùng | Khi nhận review PR từ thành viên khác (repo merge qua PR). |
| `requesting-code-review` | Tuỳ chọn | Trùng vai trò với `/code-review` có sẵn trong Claude Code. |
| `finishing-a-development-branch` | Tuỳ chọn | Repo làm việc qua branch + PR (`git log`: merge PR #39, #40). |
| `using-git-worktrees` | Không cần | Claude desktop app đã tự quản worktree cho session. |
| `dispatching-parallel-agents`, `writing-skills`, `diagnosing-superpowers` | Khi cần | Không ảnh hưởng luồng hằng ngày. |

**Quan hệ với các skill FE của project** (`.claude/skills/`): superpowers là *process skill*, các skill FE là *implementation skill*. Theo `using-superpowers`, process skill chạy trước (brainstorming/debugging), rồi tới skill FE (`frontend-best-practices` → `vercel-react-best-practices`, `shadcn`, `web-design-guidelines`). Không xung đột.

**Thứ tự ưu tiên:** superpowers tự ghi "User instructions (CLAUDE.md, …) take precedence over skills". Do đó `~/.claude/CLAUDE.md` (smallest diff, không abstraction đoán trước, không nuốt lỗi…) và `CLAUDE.md` của repo vẫn thắng.

## 3. Rủi ro cần biết
- **Chi phí context:** hook chèn `using-superpowers` mỗi session + nhiều skill dài (brainstorming 316 dòng, TDD 330, subagent-driven 339).
- **Kích hoạt quá đà:** quy tắc "1% khả năng thì phải gọi skill" làm câu hỏi nhỏ cũng đi qua quy trình. Ghi rõ ngoại lệ trong CLAUDE.md (mục 4).
- **Plugin chạy hook (shell script) mỗi lần mở session.** Đã đọc `hooks/session-start`: chỉ đọc file skill và in JSON, không gọi mạng.
- **Cập nhật:** bản marketplace được pin theo commit; cập nhật qua `/plugin` khi marketplace đổi.

## 4. Cách áp dụng (chờ duyệt)
1. **Cài plugin ở scope project** để cả nhóm dùng chung (ghi vào `.claude/settings.json` của repo). Trong Claude Code CLI:
   ```bash
   claude plugin install superpowers@claude-plugins-official --scope project
   ```
   Hoặc thêm tay vào `.claude/settings.json`:
   ```json
   { "enabledPlugins": { "superpowers@claude-plugins-official": true } }
   ```
   Muốn chỉ mình dùng: `--scope local` (ghi vào `.claude/settings.local.json`, không commit).
2. **Thêm `CLAUDE.md` ở root repo** với các điều chỉnh cho superpowers (đề xuất):
   ```markdown
   ## Superpowers trong repo này
   - Plan và design doc lưu ở `docs/superpowers/` (specs/, plans/).
   - TDD bắt buộc cho `backend/` (jest). Với `frontend/`: chưa có test runner, thay bằng `npx tsc --noEmit` + `npm run build` + xem UI thật, cho tới khi có Vitest/Playwright.
   - Việc nhỏ, rõ ràng (sửa text, style, một hàm): không cần brainstorming/writing-plans.
   - Verify:
     - backend: `npx eslint "{src,apps,libs,test}/**/*.ts"` (không dùng `npm run lint` vì có `--fix`), `npm test`, `npm run build`
     - frontend: `npx tsc --noEmit`, `npm run build`
   - Code FE theo skill `frontend-best-practices`.
   ```
3. **Chạy thử một task thật** (ví dụ thêm Vitest cho frontend, hoặc sửa race refresh token ở `frontend/src/config/axios.config.ts`) rồi chỉnh CLAUDE.md theo kết quả.
