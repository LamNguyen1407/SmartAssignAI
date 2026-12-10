# ADR 006 — Deploy một máy bằng Docker Compose sau một reverse proxy

Ngày: 2026-12-10 · Trạng thái: đề xuất

## Bối cảnh

Hướng hai service có ba tiến trình phía server cộng `runner`. Trên host miễn phí, mỗi service ngủ sau 15 phút và mất khoảng một phút khởi động lại; hai service nối tiếp là hai lần chờ. Cookie đăng nhập đang đặt `sameSite: 'strict'` (`backend/src/modules/auth/auth.controller.ts:39`), nên frontend và backend khác site thì cookie không được gửi. `runner` cần Docker.

## Lựa chọn

- Một file compose dựng mọi thứ: reverse proxy, `web`, `api`, `ai-api`, `ai-worker`, `runner`, và MongoDB cục bộ cho dev.
- Reverse proxy đưa `/` tới Next.js và `/api/*` tới NestJS trên cùng một origin.
- Laptop là môi trường demo chính cho buổi bảo vệ. Demo công khai dùng một VM bằng credit sinh viên, cùng file compose, trỏ tới Atlas.
- Không dùng Vercel hay host miễn phí cho từng service.

## Hệ quả

- Không cold start, không phải đổi chính sách cookie, sandbox có sẵn Docker.
- Phải tự lo HTTPS (reverse proxy tự cấp chứng chỉ), cập nhật máy, và hết credit thì hết demo công khai (giá VM chưa kiểm chứng).
- `runner` nằm cùng máy với phần còn lại trong cấu hình này: thoát sandbox là mất cả máy. Giảm bằng container khoá chặt và tài khoản database ít quyền; khi có điều kiện thì đặt `runner` trên máy riêng.
