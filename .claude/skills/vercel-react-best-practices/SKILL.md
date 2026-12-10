---
name: vercel-react-best-practices
description: React và Next.js performance guidelines của Vercel Engineering, đã chỉnh cho frontend SmartAssignAI (Next 15.5 App Router, React 19.1, TanStack Query v5, backend NestJS riêng). Dùng khi viết, review hoặc refactor component/page/hook trong `frontend/`, khi động tới data fetching, bundle size, re-render, hoặc khi trang chậm.
license: MIT
metadata:
  author: vercel
  version: "1.0.0"
  adapted-for: SmartAssignAI frontend
---

# Vercel React Best Practices

> **Nguồn:** [vercel-labs/agent-skills/skills/react-best-practices](https://github.com/vercel-labs/agent-skills/tree/main/skills/react-best-practices) (MIT, commit `5a37a63`, 2026-11-20). Các file `rules/*.md` giữ nguyên bản gốc; chỉ SKILL.md được chỉnh. Bỏ `AGENTS.md` (bản gộp, trùng với `rules/`).

Comprehensive performance optimization guide for React and Next.js applications, maintained by Vercel. Contains 70 rules across 8 categories, prioritized by impact to guide automated refactoring and code generation.

## Áp dụng cho SmartAssignAI (đọc trước bảng rule)

Frontend này khác giả định của bản gốc ở 3 điểm, nên thứ tự ưu tiên và một số rule đổi:

1. **Data nằm ở backend NestJS riêng** (`NEXT_PUBLIC_API_BASE_URL`, cookie JWT do backend set), không có DB hay Server Action trong Next. Gần như mọi page là Client Component và fetch qua TanStack Query + `axiosClient` (`frontend/src/config/axios.config.ts`).
2. **Server state dùng TanStack Query v5, không dùng SWR.** `client-swr-dedup` → áp dụng tinh thần (dedup, cache theo key) bằng React Query: key factory + `queryOptions`, `staleTime` hợp lý; **không** thêm SWR.
3. **Next 15.5, không phải 16**: `middleware.ts` vẫn là middleware (chưa đổi tên `proxy`); `params`/`searchParams` là Promise ở Server Component (Client Component dùng `useParams`).

| Nhóm | Mức cho project này | Ghi chú |
|---|---|---|
| `async-*` | HIGH | Chủ yếu ở client: query độc lập chạy song song, không chain query con khi cha lấy được; `async-suspense-boundaries` khi chuyển page sang Server Component |
| `bundle-*` | **CRITICAL** | App nhập antd + radix + react-markdown + rehype-highlight + sweetalert2 ở client: ưu tiên `bundle-dynamic-imports` (modal, markdown renderer, calendar), `bundle-barrel-imports` (antd icons, lucide) |
| `rerender-*` | **HIGH** | Zustand: selector hẹp (`rerender-derived-state`, `rerender-defer-reads`); chat input dài: `rerender-use-deferred-value`, `rerender-transitions`; `rerender-derived-state-no-effect`, `rerender-move-effect-to-event` sửa đúng các `useEffect` sync state hiện có |
| `rendering-*` | MEDIUM | `rendering-content-visibility` cho lịch sử chat dài; `rendering-conditional-render` |
| `client-*` | MEDIUM | `client-localstorage-schema` nếu lưu draft chat; **không** lưu token vào localStorage |
| `server-*` | LOW (hiện tại) | Chỉ áp khi chuyển page sang Server Component. Bỏ qua `server-auth-actions`, `server-after-nonblocking`, `server-cache-lru` (không có Server Action / DB trong Next) |
| `js-*`, `advanced-*` | LOW | Chỉ khi profile thấy hot path |

Luật đi kèm (từ `CLAUDE.md` của user và skill `frontend-best-practices`): smallest diff; không tối ưu khi chưa có lý do; không `useMemo`/`useCallback` đoán trước (`rerender-simple-expression-in-memo`); sửa perf phải có bằng chứng trước/sau (React DevTools Profiler, `next build` output size, Lighthouse).

## When to Apply

Reference these guidelines when:
- Writing new React components or Next.js pages
- Implementing data fetching (client or server-side)
- Reviewing code for performance issues
- Refactoring existing React/Next.js code
- Optimizing bundle size or load times

## Rule Categories by Priority

| Priority | Category | Impact | Prefix |
|----------|----------|--------|--------|
| 1 | Eliminating Waterfalls | CRITICAL | `async-` |
| 2 | Bundle Size Optimization | CRITICAL | `bundle-` |
| 3 | Server-Side Performance | HIGH | `server-` |
| 4 | Client-Side Data Fetching | MEDIUM-HIGH | `client-` |
| 5 | Re-render Optimization | MEDIUM | `rerender-` |
| 6 | Rendering Performance | MEDIUM | `rendering-` |
| 7 | JavaScript Performance | LOW-MEDIUM | `js-` |
| 8 | Advanced Patterns | LOW | `advanced-` |

## Quick Reference

### 1. Eliminating Waterfalls (CRITICAL)

- `async-cheap-condition-before-await` - Check cheap sync conditions before awaiting flags or remote values
- `async-defer-await` - Move await into branches where actually used
- `async-parallel` - Use Promise.all() for independent operations
- `async-dependencies` - Use better-all for partial dependencies
- `async-api-routes` - Start promises early, await late in API routes
- `async-suspense-boundaries` - Use Suspense to stream content

### 2. Bundle Size Optimization (CRITICAL)

- `bundle-barrel-imports` - Import directly, avoid barrel files
- `bundle-analyzable-paths` - Prefer statically analyzable import and file-system paths to avoid broad bundles and traces
- `bundle-dynamic-imports` - Use next/dynamic for heavy components
- `bundle-defer-third-party` - Load analytics/logging after hydration
- `bundle-conditional` - Load modules only when feature is activated
- `bundle-preload` - Preload on hover/focus for perceived speed

### 3. Server-Side Performance (HIGH)

- `server-auth-actions` - Authenticate server actions like API routes
- `server-cache-react` - Use React.cache() for per-request deduplication
- `server-cache-lru` - Use LRU cache for cross-request caching
- `server-dedup-props` - Avoid duplicate serialization in RSC props
- `server-hoist-static-io` - Hoist static I/O (fonts, logos) to module level
- `server-no-shared-module-state` - Avoid module-level mutable request state in RSC/SSR
- `server-serialization` - Minimize data passed to client components
- `server-parallel-fetching` - Restructure components to parallelize fetches
- `server-parallel-nested-fetching` - Chain nested fetches per item in Promise.all
- `server-after-nonblocking` - Use after() for non-blocking operations

### 4. Client-Side Data Fetching (MEDIUM-HIGH)

- `client-swr-dedup` - Use SWR for automatic request deduplication *(project này: dùng TanStack Query, không thêm SWR)*
- `client-event-listeners` - Deduplicate global event listeners
- `client-passive-event-listeners` - Use passive listeners for scroll
- `client-localstorage-schema` - Version and minimize localStorage data

### 5. Re-render Optimization (MEDIUM)

- `rerender-defer-reads` - Don't subscribe to state only used in callbacks
- `rerender-memo` - Extract expensive work into memoized components
- `rerender-memo-with-default-value` - Hoist default non-primitive props
- `rerender-dependencies` - Use primitive dependencies in effects
- `rerender-derived-state` - Subscribe to derived booleans, not raw values
- `rerender-derived-state-no-effect` - Derive state during render, not effects
- `rerender-functional-setstate` - Use functional setState for stable callbacks
- `rerender-lazy-state-init` - Pass function to useState for expensive values
- `rerender-simple-expression-in-memo` - Avoid memo for simple primitives
- `rerender-split-combined-hooks` - Split hooks with independent dependencies
- `rerender-move-effect-to-event` - Put interaction logic in event handlers
- `rerender-transitions` - Use startTransition for non-urgent updates
- `rerender-use-deferred-value` - Defer expensive renders to keep input responsive
- `rerender-use-ref-transient-values` - Use refs for transient frequent values
- `rerender-no-inline-components` - Don't define components inside components

### 6. Rendering Performance (MEDIUM)

- `rendering-animate-svg-wrapper` - Animate div wrapper, not SVG element
- `rendering-content-visibility` - Use content-visibility for long lists
- `rendering-hoist-jsx` - Extract static JSX outside components
- `rendering-svg-precision` - Reduce SVG coordinate precision
- `rendering-hydration-no-flicker` - Use inline script for client-only data
- `rendering-hydration-suppress-warning` - Suppress expected mismatches
- `rendering-activity` - Use Activity component for show/hide
- `rendering-conditional-render` - Use ternary, not && for conditionals
- `rendering-usetransition-loading` - Prefer useTransition for loading state
- `rendering-resource-hints` - Use React DOM resource hints for preloading
- `rendering-script-defer-async` - Use defer or async on script tags

### 7. JavaScript Performance (LOW-MEDIUM)

- `js-batch-dom-css` - Group CSS changes via classes or cssText
- `js-index-maps` - Build Map for repeated lookups
- `js-cache-property-access` - Cache object properties in loops
- `js-cache-function-results` - Cache function results in module-level Map
- `js-cache-storage` - Cache localStorage/sessionStorage reads
- `js-combine-iterations` - Combine multiple filter/map into one loop
- `js-length-check-first` - Check array length before expensive comparison
- `js-early-exit` - Return early from functions
- `js-hoist-regexp` - Hoist RegExp creation outside loops
- `js-min-max-loop` - Use loop for min/max instead of sort
- `js-set-map-lookups` - Use Set/Map for O(1) lookups
- `js-tosorted-immutable` - Use toSorted() for immutability
- `js-flatmap-filter` - Use flatMap to map and filter in one pass
- `js-request-idle-callback` - Defer non-critical work to browser idle time

### 8. Advanced Patterns (LOW)

- `advanced-effect-event-deps` - Don't put `useEffectEvent` results in effect deps
- `advanced-event-handler-refs` - Store event handlers in refs
- `advanced-init-once` - Initialize app once per app load
- `advanced-use-latest` - useLatest for stable callback refs

## How to Use

Read individual rule files for detailed explanations and code examples:

```
rules/async-parallel.md
rules/bundle-barrel-imports.md
```

Each rule file contains:
- Brief explanation of why it matters
- Incorrect code example with explanation
- Correct code example with explanation
- Additional context and references

Đọc `rules/_sections.md` để xem mô tả từng nhóm. Bản gộp `AGENTS.md` không được vendor vào repo; cần thì xem bản gốc ở link Nguồn.
