# ADR 006 — Deploy một máy bằng Docker Compose sau một reverse proxy

Ngày: 2026-12-10 · Trạng thái: chấp nhận (chủ repo duyệt 2026-12-13)

## Bối cảnh

Hướng hai service có ba tiến trình phía server cộng `runner`. Trên host miễn phí, mỗi service ngủ sau 15 phút và mất khoảng một phút khởi động lại; hai service nối tiếp là hai lần chờ. Cookie đăng nhập đang đặt `sameSite: 'strict'` (`backend/src/modules/auth/auth.controller.ts:38`), nên frontend và backend khác site thì cookie không được gửi. `runner` cần Docker.

## Lựa chọn

- Compose production dựng reverse proxy, `web`, `api`, `ai-api`, `ai-worker`, `runner`. Compose dev `deploy/compose.dev.yml` dựng `mongo`, `ai-api`, `ai-worker`; backend và frontend chạy trên máy.
- Ngoại lệ dev (duyệt 2026-12-11): compose dev publish `ai-api` ở `127.0.0.1:8100`, vẫn đòi token.
- Reverse proxy đưa `/` tới Next.js và `/api/*` tới NestJS trên cùng một origin.
- Laptop là môi trường demo chính cho buổi bảo vệ. Demo công khai dùng một VM bằng credit sinh viên, cùng compose production, trỏ tới Atlas.
- Không dùng Vercel hay host miễn phí cho từng service.

## Hệ quả

- Không cold start, không phải đổi chính sách cookie, sandbox có sẵn Docker.
- Phải tự lo HTTPS (reverse proxy tự cấp chứng chỉ), cập nhật máy, và hết credit thì hết demo công khai (giá VM chưa kiểm chứng).
- `runner` nằm cùng máy với phần còn lại trong cấu hình này: thoát sandbox là mất cả máy. Giảm bằng container khoá chặt và tài khoản database ít quyền; khi có điều kiện thì đặt `runner` trên máy riêng.
