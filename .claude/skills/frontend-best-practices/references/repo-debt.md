# Nợ kỹ thuật hiện có ở `frontend/` (đọc code ngày 2026-12-10, rà lại sau M1 ngày 2026-12-12)

Đây là hiện trạng, **không phải mẫu để copy**. Chỉ sửa khi task đụng tới đúng chỗ đó hoặc user duyệt riêng (smallest diff).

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
| Refresh thất bại thì `window.location.href = "/login"` (race đã sửa ở `afcc9f3`: mọi request 401 dùng chung một promise refresh, `src/lib/refresh.ts`) | `src/config/axios.config.ts` (interceptor, nhánh `catch`) | Điều hướng bằng router; xoá state auth trước khi chuyển trang |
| `NEXT_PUBLIC_API_BASE_URL` có fallback `localhost` | `src/config/axios.config.ts:5` | Fail rõ ràng khi thiếu env ở production |

## State & data
| Vấn đề | Bằng chứng | Hướng sửa |
|---|---|---|
| `user: any` trong store; destructure cả store | `src/stores/useAuthStore.ts:4`; `src/app/(dashboard)/dashboard/user/page.tsx:27` | Type `AuthUser`, selector hẹp |
| `QueryClient` mặc định, không `defaultOptions` | `src/providers/ReactQueryProvider.tsx` | Đặt `staleTime`, `retry` |
| Query key là chuỗi lặp tay | `['dashboard-get-all-user']`, `['dashboard-get-course-file']`, `["ChatMessage", sessionId]` | Key factory theo §2 |
| `any` ở handler/response | `src/app/forgot-password/page.tsx:27`; `src/app/reset-password/page.tsx:37`; `src/components/dashboard/DashboardLayout.tsx:44` (`handleSlider`) | `unknown` + helper lỗi; type response |
| Tất cả file TSX là client (`"use client"` ở gần như mọi page) | grep `use client` | Chuyển page tĩnh/đọc sang Server Component khi sửa tới |

## UI / chất lượng code
| Vấn đề | Bằng chứng | Hướng sửa |
|---|---|---|
| Hai file layout trùng tên khác hoa/thường | `components/dashboard/DashboardLayout.tsx` (dùng ở `app/(dashboard)/layout.tsx:3`) và `dashboard-layout.tsx` (dùng ở `app/page.tsx:1`) | Hợp nhất sau khi xác nhận khác biệt thật |
| Metadata mặc định | `src/app/layout.tsx:15-16` ("Create Next App") | Đặt title/description thật, `lang` |
| `@ant-design/icons` được import nhưng không có trong `dependencies` (đang ăn theo antd) | `src/app/(dashboard)/dashboard/user/page.tsx:5`; `package.json` | Thêm vào `dependencies` đúng version antd yêu cầu |
| Nhiều UI lib chồng nhau: shadcn + radix + antd + sweetalert2 + react-toastify (+ gói `toastify`) | `package.json` | Chốt quy ước §5; gói `toastify` không được import ở đâu trong `src/` → xoá khỏi dependencies |
| Khối code chết bị comment trong `ChatSidebar.tsx` (165 dòng bắt đầu bằng `//`, file 386 dòng) | `src/components/chat/ChatSidebar.tsx:95,130,167` | Xoá khối comment (đã có git history), tách component khi sửa tới |
| Dashboard tràn ngang ở 375 px: `Sider` antd rộng cố định 260 px, `breakpoint="lg"` chỉ thu về 80 px chứ không ẩn | `src/components/dashboard/DashboardLayout.tsx:58-64` (`width={260}`, `collapsedWidth={80}`), `className` có `!sticky` | Dùng `collapsedWidth={0}` hoặc `Drawer` dưới `lg` |
| Menu dashboard luôn tô sáng "Tổng quan" dù đang ở trang khác | `src/components/dashboard/DashboardLayout.tsx:81` (`defaultSelectedKeys={['/dashboard']}` thay vì `selectedKeys` theo `usePathname()`) | Tính `selectedKeys` từ pathname |
| Không mở được danh sách phiên chat ở màn nhỏ: sidebar chỉ hiện từ `lg`, dưới đó sinh viên không xem lại được phiên cũ | `src/app/(user)/chat/page.tsx:79`, `src/app/(user)/chat/[id]/page.tsx:74` (`<aside className="hidden … lg:flex">`) | Thêm nút mở sidebar dạng `Sheet` (shadcn) dưới `lg` |
| `ChatSidebar` dùng `transition-all` và chuỗi in hoa "ĐANG XÓA..." / "XÁC NHẬN" / "HỦY" viết cứng | `src/components/chat/ChatSidebar.tsx:245,266,278,313,370` (`transition-all`), `:372` | Liệt kê thuộc tính cần chuyển (`transition-colors`, `transition-opacity`); chữ thường trong chuỗi, để CSS `uppercase` nếu cần |

## Đã xử lý
| Hàng cũ | Commit |
|---|---|
| Không có test runner | `18fbd9e` (Vitest + RTL, `npm test`); E2E Playwright ở `e2e/` gốc repo (M1i) |
| Refresh token không chống race | `afcc9f3` (`src/lib/refresh.ts`: một promise refresh dùng chung) |
| URL backend hardcode, bỏ qua `axiosClient` | `9e9ecf2` (`course.service.ts` dùng `axiosClient`, xoá `app/chatbot`), `afcc9f3` (`chat.service.ts` bỏ URL hardcode) |

| Route `/chatbot` không nằm trong `protectedRoutes` | `9e9ecf2` (xoá `app/chatbot`) |
| `any` ở handler chat, khối code chết hàng trăm dòng trong hai page chat, `components/chat/ChatPage.tsx` | `952c55b` (viết lại hai page chat), `9e9ecf2` (xoá `ChatPage.tsx`) |
| Ghi chú "`tsc`/`build` chưa chạy, baseline chưa biết" | `node_modules` đã cài; `npx tsc --noEmit` và `npm run build` nằm trong lệnh verify của `CLAUDE.md` và chạy ở mỗi mốc M1 |