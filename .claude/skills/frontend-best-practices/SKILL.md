---
name: frontend-best-practices
description: Điểm vào cho mọi việc trong `frontend/` của SmartAssignAI (Next.js 15 App Router, React 19, TypeScript, TanStack Query v5, Zustand, shadcn/ui + antd, Tailwind v4). Dùng khi thêm hoặc sửa page, component, service gọi API, form, store, middleware, hoặc review code FE. Chỉ ra skill con cần đọc (vercel-react-best-practices, shadcn, web-design-guidelines) và các quy ước riêng của repo.
---

# Frontend best practices — SmartAssignAI

Skill này ghép các skill FE công khai đã chỉnh cho repo, cộng phần quy ước riêng mà các skill đó không có. Convention của repo thắng sở thích cá nhân; code cũ ở `references/repo-debt.md` là nợ kỹ thuật, **không copy**.
Không đoán API của lib: version thật ở `frontend/package.json` (next 15.5.3, react 19.1, @tanstack/react-query ^5.90, zustand ^5, zod ^4, react-hook-form ^7.66, antd ^6.0.0-alpha, tailwindcss ^4).

## Đọc skill nào khi nào
| Việc | Đọc thêm |
|---|---|
| Viết/sửa component, page, hook; data fetching; bundle; re-render; trang chậm | skill `vercel-react-best-practices` (Vercel, đã chỉnh ưu tiên cho app client-heavy này) |
| UI ở trang người dùng (chat, login/register, reset password), thêm component `components/ui` | skill `shadcn` (official shadcn/ui, đã thêm context radix/new-york và quy ước antd/toast) |
| Review UI/UX/a11y, "check giao diện", trước khi báo xong một màn hình | skill `web-design-guidelines` (Vercel Web Interface Guidelines) |
| Màn dashboard (`app/(dashboard)`) | antd: theo pattern ở `app/(dashboard)/dashboard/user/page.tsx` + mục 4 dưới đây |

## 1. Next.js 15 App Router (rút từ Vercel `next-best-practices`, bản cho Next 15)
- Mặc định Server Component; `"use client"` chỉ ở **lá** cần state/effect/handler/browser API. `layout.tsx`/`page.tsx` giữ server nếu được; bọc phần tương tác vào component con.
- Client Component **không được** `async`. Props từ Server → Client phải serializable (không function trừ Server Action, không `Date`/`Map`/`Set`/class instance).
- Next 15: `params`, `searchParams`, `cookies()`, `headers()` là **Promise** ở Server Component (`await params`, hoặc `use(params)`); Client Component dùng `useParams`/`useSearchParams`. Component dùng `useSearchParams` phải nằm trong `<Suspense>`.
- File convention: `loading.tsx` / `error.tsx` (phải là Client Component, có `reset`) cho route group có fetch; `not-found.tsx`; `global-error.tsx` cho lỗi ở root layout. `redirect()`/`notFound()` không bọc trong `try/catch` (hoặc rethrow).
- Metadata: `export const metadata` / `generateMetadata` ở route chính; root layout đặt `lang="vi"` khi UI là tiếng Việt.
- `middleware.ts` (Next 15 vẫn tên này) chạy ở edge: chỉ redirect nhanh, có `export const config = { matcher }`, không import lib client (react-toastify, antd).
- `next/image` cho ảnh, `next/font` cho font (đã có ở root layout), `next/dynamic` cho component nặng phía client.
- **Data pattern của repo này:** dữ liệu nằm ở backend NestJS (cookie JWT do backend set trên domain API), nên mặc định là **Client Component + TanStack Query + `axiosClient`**. Không thêm Server Action hay Route Handler để proxy backend nếu task không yêu cầu; muốn fetch ở Server Component thì phải forward cookie và nêu trong plan.

## 2. Server state — TanStack Query v5
(Không tìm được skill TanStack Query công khai còn được duy trì; mục này theo docs chính thức TanStack v5 và hướng dẫn TanStack Query của Next.js.)
- Mọi gọi backend đi qua `src/services/*.service.ts` → `axiosClient` (`src/config/axios.config.ts`). Không `axios` trần, không hardcode `http://localhost:3001`.
- Query key từ **key factory** theo domain + `queryOptions` để `useQuery`, `prefetchQuery`, `invalidateQueries` dùng chung một định nghĩa:
  ```ts
  export const courseKeys = {
    all: ["course"] as const,
    list: () => [...courseKeys.all, "list"] as const,
    detail: (id: string) => [...courseKeys.all, "detail", id] as const,
  };
  export const courseListQuery = () =>
    queryOptions({ queryKey: courseKeys.list(), queryFn: fetchCourses });
  ```
- Mutation: `onSuccess` invalidate theo key factory; lỗi hiển thị qua helper chung (mục 5).
- `QueryClient` có `defaultOptions.queries` (`staleTime` > 0, không retry lỗi 4xx) thay vì mặc định `staleTime: 0`.
- Không copy server state vào Zustand/useState; không `useEffect` để sync `data` → state (dùng `select` hoặc tính trong render).
- Chat: draft và optimistic message ở client; lịch sử từ server theo `sessionId`.

## 3. Client state — Zustand
- Chỉ cho state UI/phiên toàn cục (user hiện tại, sidebar). Selector hẹp: `useAuthStore((s) => s.role)`, không destructure cả store.
- Type đầy đủ, không `any`. Form state → react-hook-form; filter/tab/page → URL `searchParams`.

## 4. Form, UI lib, thông báo
- react-hook-form + `@hookform/resolvers/zod` + schema zod; type bằng `z.infer`. Không validate tay trong handler. Disable submit khi `isPending`.
- **Một màn hình một hệ UI:** trang người dùng → shadcn; dashboard → antd (Table/Modal/Form). Không thêm hệ UI thứ ba.
- Toast: `react-toastify` (đã mount ở `AuthWrapper.tsx`). Confirm xoá: SweetAlert2 ở code cũ, `AlertDialog` shadcn ở UI shadcn mới. Không thêm thư viện thông báo khác.

## 5. Lỗi & trạng thái
- Mỗi query/mutation có đủ 4 trạng thái: loading (Skeleton), error (có retry), empty, success.
- Chuẩn hoá lỗi API một chỗ (`getErrorMessage(err: unknown)` hoặc interceptor); message tiếng Việt, không lộ message thô của server. `catch (err: unknown)`, cấm `err: any`, không nuốt lỗi.

## 6. Auth & bảo mật
- Token ở cookie do backend set (`withCredentials: true`); FE không đọc/ghi token bằng `js-cookie`/`localStorage`.
- `middleware.ts` + `jwtDecode` chỉ để điều hướng UX (không verify chữ ký). Quyền thật do guard NestJS kiểm ở mỗi endpoint; FE ẩn nút theo role chỉ là UX.
- Refresh token: nhiều request 401 đồng thời dùng chung một promise refresh.
- Không `dangerouslySetInnerHTML`. Markdown từ AI/người dùng: `react-markdown` + `rehype-sanitize`; dùng `rehype-raw` thì `rehype-sanitize` phải chạy sau nó.
- Chỉ `NEXT_PUBLIC_*` lộ ra client; không secret trong FE; không commit `.env*`.

## 7. Cấu trúc & code style
- `app/` route · `components/<domain>/` · `components/ui/` (shadcn, sửa qua CLI) · `services/` · `stores/` · `hooks/` · `interface/` · `lib/` · `config/` · `const/`.
- Component `PascalCase.tsx`, hook `useXxx`, service `xxx.service.ts`. Một component một file, không hai file trùng tên khác hoa/thường.
- `strict` đã bật: không `any`, không `as` để im compiler. File > ~250 dòng → tách hook/component. Không comment code chết. `useEffect` chỉ để đồng bộ với hệ thống ngoài. List dùng `key` theo id.

## 8. Verify trước khi báo xong
Repo **chưa có** ESLint config cho FE (`references/repo-debt.md`). Tối thiểu:
- `cd frontend && npx tsc --noEmit`, `npm test` (Vitest + React Testing Library, có từ M1g) và `npm run build` (deps chưa cài thì `npm ci` trước). Ghi lệnh + kết quả vào báo cáo.
- Test: Vitest + React Testing Library cho client component/hook/zod schema (mock ở boundary service/axios). Luồng E2E (giảng viên tải đề, sinh viên hỏi, phiên chỉ xem) bằng Playwright ở `e2e/` gốc repo (`e2e/README.md`); async Server Component cũng kiểm bằng Playwright (Vitest chưa hỗ trợ async RSC — theo docs Next.js 15). Sửa bug: test tái hiện trước.
- Thay đổi UI: chạy `npm run dev`, xem thật (loading/error/empty, bề ngang mobile), rồi tự review bằng skill `web-design-guidelines` trên file đã sửa. Không xem được thì nói rõ là chưa xem.

## Checklist
- [ ] `"use client"` chỉ ở file cần; không lib client trong middleware/Server Component
- [ ] Gọi API qua service + `axiosClient`; query key từ factory; mutation invalidate đúng key
- [ ] Không `any`; lỗi `unknown` được thu hẹp; đủ loading/error/empty
- [ ] Form zod + react-hook-form; không thêm UI lib/toast mới
- [ ] Đã qua các rule liên quan của `vercel-react-best-practices` / `shadcn`; UI đã review bằng `web-design-guidelines`
- [ ] `tsc --noEmit`, `npm test` và `npm run build` đã chạy, kết quả ghi kèm
