# Nợ kỹ thuật hiện có ở `frontend/` (đọc code ngày 2026-12-10, cập nhật sau M1g ngày 2026-12-12)

Đây là hiện trạng, **không phải mẫu để copy**. Chỉ sửa khi task đụng tới đúng chỗ đó hoặc user duyệt riêng (smallest diff).
`node_modules` chưa cài lúc khảo sát nên `tsc`/`build` chưa được chạy; baseline lỗi type chưa biết.

## Tooling
| Vấn đề | Bằng chứng | Hướng sửa |
|---|---|---|
| Không có ESLint config, không script `lint` | `package.json` scripts chỉ `dev/build/start`; không có `eslint.config.*`/`.eslintrc*` | Thêm `eslint` + `eslint-config-next`; bật `@tanstack/eslint-plugin-query` (đã có trong devDependencies nhưng chưa dùng được) |
| `middleware.ts` không export `config.matcher` (matcher chỉ nằm trong comment ở `next.config.ts`) nên chạy trên mọi request, gồm static asset | `src/middleware.ts`, `next.config.ts` | Thêm `export const config = { matcher }` trong `middleware.ts` |

## Kiến trúc & bảo mật
| Vấn đề | Bằng chứng | Hướng sửa |
|---|---|---|
| Toàn bộ app bọc trong một Client wrapper chặn render tới khi `checkAuth` xong | `src/app/AuthWrapper.tsx` (`if (loading) return <Loading/>`), dùng ở `src/app/layout.tsx` | Tách provider khỏi gating auth; gating theo route group; dùng middleware + guard backend |
| `middleware.ts` import `react-toastify` (không dùng, lib client trong edge) | `src/middleware.ts:4` | Xoá import |
| `jwtDecode` không verify chữ ký, `decode: any` | `src/middleware.ts:9` | Chấp nhận chỉ để redirect UX; backend guard là nguồn sự thật; type payload |
| Redirect tới `/403` nhưng không có route | `src/middleware.ts:37`; `src/app/` không có `403` | Thêm `app/403/page.tsx` hoặc đổi sang `/login` |
| Route `/chatbot` không nằm trong `protectedRoutes` | `src/middleware.ts:13`, `src/app/chatbot/page.tsx` | Xác nhận route còn dùng; thêm vào protected hoặc xoá |
| Refresh thất bại thì `window.location.href = "/login"` (race đã sửa ở `afcc9f3`: mọi request 401 dùng chung một promise refresh, `src/lib/refresh.ts`) | `src/config/axios.config.ts` (interceptor, nhánh `catch`) | Điều hướng bằng router; xoá state auth trước khi chuyển trang |
| `NEXT_PUBLIC_API_BASE_URL` có fallback `localhost` | `src/config/axios.config.ts:5` | Fail rõ ràng khi thiếu env ở production |

## State & data
| Vấn đề | Bằng chứng | Hướng sửa |
|---|---|---|
| `user: any` trong store; destructure cả store | `src/stores/useAuthStore.ts:4`; `src/app/(dashboard)/dashboard/user/page.tsx:27` | Type `AuthUser`, selector hẹp |
| `QueryClient` mặc định, không `defaultOptions` | `src/providers/ReactQueryProvider.tsx` | Đặt `staleTime`, `retry` |
| Query key là chuỗi lặp tay | `['dashboard-get-all-user']`, `['dashboard-get-course-file']`, `["ChatMessage", sessionId]` | Key factory theo §2 |
| `any` ở handler/response | `src/app/(user)/chat/page.tsx:507,556`; `src/app/(user)/chat/[id]/page.tsx:546,553`; `src/app/forgot-password/page.tsx:27`; `src/app/reset-password/page.tsx:37` | `unknown` + helper lỗi; type response |
| Tất cả file TSX là client (`"use client"` ở gần như mọi page) | grep `use client` | Chuyển page tĩnh/đọc sang Server Component khi sửa tới |

## UI / chất lượng code
| Vấn đề | Bằng chứng | Hướng sửa |
|---|---|---|
| Hai file layout trùng tên khác hoa/thường | `components/dashboard/DashboardLayout.tsx` (dùng ở `app/(dashboard)/layout.tsx:3`) và `dashboard-layout.tsx` (dùng ở `app/page.tsx:1`) | Hợp nhất sau khi xác nhận khác biệt thật |
| Metadata mặc định | `src/app/layout.tsx:15-16` ("Create Next App") | Đặt title/description thật, `lang` |
| `@ant-design/icons` được import nhưng không có trong `dependencies` (đang ăn theo antd) | `src/app/(dashboard)/dashboard/user/page.tsx:5`; `package.json` | Thêm vào `dependencies` đúng version antd yêu cầu |
| Nhiều UI lib chồng nhau: shadcn + radix + antd + sweetalert2 + react-toastify (+ gói `toastify`) | `package.json` | Chốt quy ước §5; gói `toastify` không được import ở đâu trong `src/` → xoá khỏi dependencies |
| File lớn, hàng trăm dòng code chết bị comment (bản cũ nằm trên, bản đang chạy bắt đầu ~dòng 472) | `app/(user)/chat/page.tsx`, `app/(user)/chat/[id]/page.tsx`; `components/chat/ChatPage.tsx` (432 dòng) | Xoá khối comment (đã có git history), tách hook/component khi sửa tới. Cần xác nhận `ChatPage.tsx` còn được dùng không trước khi sửa |

## Đã xử lý
| Hàng cũ | Commit |
|---|---|
| Không có test runner | `18fbd9e` (Vitest + RTL, `npm test`); E2E Playwright ở `e2e/` gốc repo (M1i) |
| Refresh token không chống race | `afcc9f3` (`src/lib/refresh.ts`: một promise refresh dùng chung) |
| URL backend hardcode, bỏ qua `axiosClient` | `9e9ecf2` (`course.service.ts` dùng `axiosClient`, xoá `app/chatbot`), `afcc9f3` (`chat.service.ts` bỏ URL hardcode) |
