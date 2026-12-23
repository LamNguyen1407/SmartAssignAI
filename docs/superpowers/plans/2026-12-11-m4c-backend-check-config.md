# M4c Backend: cấu hình tự kiểm tra, file khung, nhóm test — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Giảng viên khai báo lệnh biên dịch, file phải nộp, quy định, file khung `initial.zip` và các nhóm test `public` của một bài tập lớn qua route NestJS; mọi đầu vào được kiểm ngay lúc khai báo theo cùng luật với `runner` (C6–C8).

**Architecture:** Module mới `backend/src/modules/check-config/` gồm hàm thuần (kiểm lệnh biên dịch, quy định, đọc mục lục zip bằng `zlib` có sẵn của Node), `CheckConfigService`, `StarterService`, `TestGroupService` và một controller. Cấu hình lưu thêm vào `Assignment` (field tuỳ chọn có mặc định), file khung là `DocumentFile` `kind = "starter"`, nhóm test là collection mới `testgroups`; file nằm ở GridFS qua `FileStorage` của M1e. `AssignmentView` và route M1 không đổi (D27).

**Tech Stack:** NestJS 10.4.20, Mongoose 8, multer 2 (qua `@nestjs/platform-express`), `node:zlib` (`inflateRawSync` có `maxOutputLength`, `crc32`), jest + supertest.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) mục 6.1 (`Assignment`, `DocumentFile`, `TestGroup`), 7.2 (quyền theo bài), 8 (file khung), 11.1 (nhóm test, zip), 11.2 S1, 21. Hợp đồng: [2026-12-11-m4-contracts.md](2026-12-11-m4-contracts.md) C6, C7, C8, C9 (năm route đầu), C10; fixture F-M4-5, F-M4-6; quyết định D5, D6, D17, D21, D27, D28 của [chỉ mục M4](2026-12-11-m4-index.md).

## Global Constraints

- **Lane `backend`**, plan đầu của lane, song song với lane `ai` và `frontend`, chạy **trước** khi `main` (M2) được merge vào nhánh. Chỉ tạo, sửa file dưới `backend/`; cần sửa ngoài thì ghi "Needs integration: <file> <thay đổi>" vào báo cáo. Không đọc code `ai/`, `frontend/`; hợp đồng là C1–C11, F-M4-1…8.
- **File M2 cũng sửa** (`backend/src/common/api-error.ts`, `api-error.spec.ts`, `backend/.env.example`, `backend/test/helpers/fake-model.ts`): chỉ thêm khối riêng ở cuối, không đổi thứ tự, không đổi tên test, không reformat phần có sẵn.
- **Commit** đúng một lệnh ghi ở bước Commit của từng task: `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`. Không `git add -A`/`.`, không `git stash`/`reset`/`checkout -- <path>`, không push, không đổi nhánh, không merge. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá lock. Review theo pathspec `-- backend/`.
- **Test:** jest chỉ chạy `src/**/*.spec.ts`; test HTTP dựng `Test.createTestingModule` + supertest + `fakeModel`, `FakeFileStorage`, `authCookie`, `listenLocal` như `backend/src/modules/assignment/spec-version.controller.spec.ts`; thân lỗi assert đủ `{statusCode, code, message: expect.any(String)}`; test helper mới đặt ở `backend/test/helpers/`, test của helper ở `backend/src/test-helpers/`. Test cần Mongo thật dùng `describeMongo` (`backend/test/helpers/mongo-test.ts`).
- **Không chạy code sinh viên hay giảng viên**: NestJS chỉ đọc mục lục zip và giải nén tối đa vài file nhỏ (`args`, `exit_code`) với `maxOutputLength`; không ghi zip ra đĩa. Không thêm dependency (không thư viện zip).
- Lỗi nghiệp vụ qua `apiError` (`backend/src/common/api-error.ts`); không nuốt lỗi; lỗi lưu GridFS sau khi đã lưu thì xoá file vừa lưu rồi ném lại (như `SpecVersionService.upload`).
- Không tên, MSSV, bài thật; zip test tự dựng trong test. Không cần mạng. Văn bản tiếng Việt, định danh tiếng Anh.
- Verify: `cd backend && npx eslint "{src,apps,libs,test}/**/*.ts" && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npm test && npm run build`.

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| C-1 | Đọc zip bằng mã tự viết (~150 dòng): tìm End of Central Directory, duyệt central directory, từ chối zip64, mã hoá, symlink, đường nguy hiểm; chỉ giải nén `args`, `exit_code` bằng `zlib.inflateRawSync(buf, {maxOutputLength})` | Không có thư viện zip trong `backend/package.json`; luật "không thêm thư viện" của chủ repo; định dạng theo PKWARE APPNOTE (https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT, chưa kiểm chứng trong lượt này — test tự dựng zip pin hành vi); `maxOutputLength` ném `ERR_BUFFER_TOO_LARGE` (đã chạy trên Node v26.4.0 của máy; https://nodejs.org/api/zlib.html) |
| C-2 | NestJS kiểm **số khai báo** (cỡ giải nén trong central directory); `runner` đếm byte thật (m4a Task 5) | C6; báo lỗi sớm cho giảng viên mà không giải nén cả zip trong tiến trình web |
| C-3 | Mỗi module đăng ký `MulterModule.registerAsync` riêng với `zipUploadLimits(cfg) = {fileSize: testZipMaxBytes + 1, files: 1, fields: 5, fieldSize: 4 * COMPILE_COMMAND_MAX_LENGTH}`, `COMPILE_COMMAND_MAX_LENGTH = 2000` (Task 1) | Cùng cách `assignment.module.ts` + `specUploadLimits`; busboy coi file đúng bằng giới hạn là vượt nên cộng 1 (`spec-version.service.ts`, chú thích của `specUploadLimits`); một trần độ dài lệnh cho cả `PUT check-config` lẫn nhóm test, DTO quyết định, `fieldSize` tính theo byte nên để rộng hơn |
| C-4 | Nhóm `driver` bắt buộc có `compileCommand` riêng, cả lúc tạo lẫn lúc `PATCH` | Lệnh của bài biên dịch `main.cpp` của file khung, không có driver (spec mục 11.1) |
| C-5 | Route nhóm test lồng dưới `/assignments/:id/test-groups/:groupId`, tìm bằng `{_id: groupId, assignmentId}` | `AssignmentManageGuard` đặt `req.assignment`; chặn IDOR cùng cách `findSpecVersion` |
| C-6 | `decodeFilename` của `spec-version.service.ts` được export và dùng lại cho tên zip | Cùng lỗi mojibake latin1 của multer (chú thích tại hàm) |

## Review Focus

1. Zip có central directory khai `size` nhỏ nhưng là zip64, hoặc có mục `../x`, `/etc/x`, symlink → 400 `invalid_zip`, không có gì được lưu → test ở Task 2, Task 4.
2. Zip tạo trên macOS (`__MACOSX/`, `.DS_Store`) hoặc nén cả thư mục gốc `initial/` → vẫn nhận, đếm đúng file → test ở Task 2, Task 4.
3. Sinh viên gọi `GET /assignments/:id/test-groups` → không thấy nhóm `hidden` (dữ liệu chèn thẳng); sinh viên gọi route ghi → 403 → test ở Task 5.
4. `PUT /assignments/:id/test-groups/<id của bài khác>/file` → 404, không đổi nhóm của bài kia → test ở Task 5.
5. Tên zip tiếng Việt (`Bộ test.zip`) hiện đúng chữ, không mojibake → test ở Task 5.

---

### Task 1: Kiểm lệnh biên dịch, file nộp, quy định; mã lỗi C10

**Files:**
- Create: `backend/src/modules/check-config/compile-command.ts`, `backend/src/modules/check-config/compile-command.spec.ts`, `backend/src/modules/check-config/check-rules.ts`, `backend/src/modules/check-config/check-rules.spec.ts`
- Create (fixture, commit riêng trước): 4 file trong `backend/test/fixtures/ai-contract/` (`assessment-request.json`, `job-assessment-succeeded.json`, `job-assessment-failed.json`, `job-stats.json`) và 5 file trong `backend/test/fixtures/browser-contract/` (`submission-view-done.json`, `check-config-view.json`, `test-groups.json`, `submission-list.json`, `job-stats.json`)
- Modify: `backend/src/common/api-error.ts` (thêm 12 mã C10 thành **một khối ở cuối** `ERROR_CODES`, mở đầu bằng chú thích `// C10 (M4)`: 11 mã 400, `self_check_not_configured: 409`), `backend/src/common/api-error.spec.ts` (thêm hằng `C10` riêng cạnh bảng K8; test hiện có so với `{...K8, ...C10}`, bỏ dòng `toHaveLength` đếm số; giữ nguyên tên test). M2 cũng sửa hai file này và đổi `K8` thành `CODES`: người điều phối giải xung đột thành `{...CODES, ...C10}` (chỉ mục, mục "File cả M2 và M4 đều sửa")

**Interfaces:**
- Produces (Task 3–5; m4d):
  - `export const COMPILE_COMMAND_MAX_LENGTH = 2000`; `export class CompileCommandError extends Error`
  - `export function splitArgs(text: string): string[]` — khoảng trắng, nháy đơn, nháy kép; nháy không đóng → `CompileCommandError`
  - `export function parseCompileCommand(text: string): { argv: string[]; output: string }` — luật C7, cùng thứ tự kiểm với bản Python
  - `export function requireCompileCommand(text: string): string` — trả lại `text` đã `trim`; lỗi → `apiError('invalid_compile_command', <lý do tiếng Việt>)`
  - `export const FILE_NAME_RE = /^[A-Za-z0-9._-]{1,64}$/`, `SUBMIT_EXTENSIONS = ['.cpp', '.cc', '.cxx', '.h', '.hpp'] as const`
  - `export function validateSubmitFiles(files: string[]): string[]` — 0–10 tên, không trùng, khớp `FILE_NAME_RE`, đuôi ∈ `SUBMIT_EXTENSIONS`; lỗi → `apiError('invalid_submit_files', …)`
  - `export interface CheckRules { allowedIncludes: string[]; bannedPatterns: string[] }`; `export function validateRules(rules: CheckRules): CheckRules` — C8 (≤ 100, ≤ 50, regex, `rule:` chỉ `no_main`/`no_output`); lỗi → `apiError('invalid_rules', …)`

- [ ] **Step 0: Tạo 9 fixture và commit ngay** — từ gốc worktree chạy script ở mục "Tạo file" của [2026-12-11-m4-fixtures.md](2026-12-11-m4-fixtures.md) với đối số `backend`; Expected: 9 dòng `wrote backend/test/fixtures/…`. Không sửa tay. Commit: `F="backend/test/fixtures"; A="$F/ai-contract"; B="$F/browser-contract"; git add -- $A/assessment-request.json $A/job-assessment-succeeded.json $A/job-assessment-failed.json $A/job-stats.json $B/submission-view-done.json $B/check-config-view.json $B/test-groups.json $B/submission-list.json $B/job-stats.json && git commit -m "test(backend): add the M4 contract fixtures" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- $A/assessment-request.json $A/job-assessment-succeeded.json $A/job-assessment-failed.json $A/job-stats.json $B/submission-view-done.json $B/check-config-view.json $B/test-groups.json $B/submission-list.json $B/job-stats.json`
- [ ] **Step 1: Viết test**
  - `compile-command.spec.ts`: `it.each` đúng 17 dòng bảng C7 (chép nguyên văn; hợp lệ → `output`; sai → ném `CompileCommandError`); nháy không đóng → lỗi; 65 token → lỗi; 2.001 ký tự → lỗi; `"g++ -o 'my prog' a.cpp"` → lỗi (tên chạy có khoảng trắng); `requireCompileCommand("g++ a.cpp")` ném `HttpException` status 400, `getResponse().code === 'invalid_compile_command'`
  - `check-rules.spec.ts`: `validateSubmitFiles(['charging.cpp'])` ok; `['a.exe']`, `['../a.cpp']`, `['a.cpp','a.cpp']`, 11 tên → `invalid_submit_files`; `validateRules` nhận đúng `rules` của F-M4-1; `['vector']`, `['<a b>']`, `['rule:unknown']`, `['1abc']`, 101 include → `invalid_rules`
  - `api-error.spec.ts`: 12 mã C10 với đúng status, 13 mã K8 không đổi
- [ ] **Step 2: Chạy `cd backend && npx jest src/modules/check-config src/common/api-error`** — Expected: FAIL (module chưa có; thiếu mã C10)
- [ ] **Step 3: Viết hai file và sửa `api-error.ts`**
- [ ] **Step 4: Chạy lại** — Expected: PASS
- [ ] **Step 5: Commit** — `git add -- backend/src/modules/check-config/compile-command.ts backend/src/modules/check-config/compile-command.spec.ts backend/src/modules/check-config/check-rules.ts backend/src/modules/check-config/check-rules.spec.ts backend/src/common/api-error.ts backend/src/common/api-error.spec.ts && git commit -m "feat(backend): validate compile commands, submit files and rules" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/check-config/compile-command.ts backend/src/modules/check-config/compile-command.spec.ts backend/src/modules/check-config/check-rules.ts backend/src/modules/check-config/check-rules.spec.ts backend/src/common/api-error.ts backend/src/common/api-error.spec.ts`

### Task 2: Đọc zip và kiểm bố cục (C6)

**Files:**
- Create: `backend/src/modules/check-config/zip-reader.ts`, `zip-reader.spec.ts`, `zip-layout.ts`, `zip-layout.spec.ts` (cùng thư mục), `backend/test/helpers/make-zip.ts`, `backend/src/test-helpers/make-zip.spec.ts`

**Interfaces:**
- Consumes: `splitArgs` (Task 1)
- Produces (Task 4, 5):
  - `export class ZipError extends Error { constructor(readonly reason: 'not_a_zip' | 'encrypted' | 'unsupported_compression' | 'zip64' | 'unsafe_path' | 'symlink' | 'duplicate_path' | 'too_many_entries' | 'too_large') }`
  - `export interface ZipLimits { maxEntries: number; maxUncompressedBytes: number }`; `export interface ZipEntry { name: string; method: 0 | 8; compressedSize: number; size: number; localHeaderOffset: number }`
  - `export function listZip(data: Buffer, limits: ZipLimits): ZipEntry[]` — EOCD (chữ ký `0x06054b50`, quét lùi tối đa 65.557 byte từ cuối); số mục `0xFFFF` hoặc cỡ/offset `0xFFFFFFFF` → `zip64`; central header `0x02014b50`: cờ bit 0 → `encrypted`; phương thức ∉ {0, 8} → `unsupported_compression`; `(externalAttr >>> 16) & 0o170000 === 0o120000` → `symlink`; luật tên C6 → `unsafe_path`; bỏ thư mục, `__MACOSX/`, `.DS_Store`; trùng tên → `duplicate_path`; > `maxEntries` → `too_many_entries`; tổng `size` > `maxUncompressedBytes` → `too_large`; mọi offset, độ dài đọc từ header (central directory, tên, extra, local header, dữ liệu nén) kiểm nằm trong buffer trước khi đọc, ngoài → `not_a_zip` (không để `RangeError` thành 500)
  - `export function readEntry(data: Buffer, entry: ZipEntry, maxBytes: number): Buffer` — local header `0x04034b50`; method 0 → cắt; method 8 → `inflateRawSync(…, {maxOutputLength: maxBytes})`, `ERR_BUFFER_TOO_LARGE` → `ZipError('too_large')`
  - `export class LayoutError extends Error` (message `cases/<case>: <lý do>` hoặc `<lý do>` chung)
  - `export function inspectStarter(data: Buffer, limits: ZipLimits): { fileCount: number }` — ≤ 200 file sau khi bỏ thư mục gốc duy nhất; > 200 → `LayoutError`
  - `export function inspectTestGroup(data: Buffer, kind: 'io' | 'driver', limits: ZipLimits): { caseNames: string[]; uncompressedSize: number }` (`uncompressedSize` = tổng `size` khai báo) — luật C6: tên case, 1–200 case, `expected` bắt buộc và `size` ≤ 1.048.576, `args` (một dòng ≤ 1.024 byte, `splitArgs` ≤ 16; `driver` không được có), `exit_code` (số nguyên 0–119), `input*`; `driver` cần ≥ 1 file phẳng `src/<file>`; `caseNames` sắp xếp
  - `test/helpers/make-zip.ts`: `makeZip(entries: Record<string, string | Buffer>, opts?: { method?: 0 | 8; symlinks?: string[]; encrypted?: string[]; declaredSize?: Record<string, number> }): Buffer` — ghi local header, central directory, EOCD; CRC bằng `zlib.crc32` (https://nodejs.org/api/zlib.html#zlibcrc32data-value; có kiểu ở `@types/node` 20.19.15 đang cài (`backend/node_modules/@types/node/zlib.d.ts:183`), chạy được trên Node v26.4.0 của máy; tài liệu Node ghi thêm từ v22.2.0, CI dùng 22.22.2)

- [ ] **Step 1: Viết test**
  - `make-zip.spec.ts`: zip một mục, method 0 và 8 → `listZip` thấy đúng tên, `readEntry` trả đúng nội dung
  - `zip-reader.spec.ts` (Review Focus 1, 2): `Buffer.from('PK')` → `not_a_zip`; zip hợp lệ bị cắt giữa central directory nhưng còn EOCD, EOCD trỏ offset ngoài buffer, `localHeaderOffset` ngoài buffer (`readEntry`) → `not_a_zip`; `../x`, `/etc/x`, `a\\x`, `a/../../x` → `unsafe_path`; symlink → `symlink`; mã hoá → `encrypted`; trùng tên → `duplicate_path`; 2.001 mục với `maxEntries: 2000` → `too_many_entries`; `declaredSize` 30 MiB → `too_large`; zip có `__MACOSX/._a` và `x/.DS_Store` → hai mục đó không có trong kết quả; EOCD khai `0xFFFF` mục → `zip64`; `readEntry` với `maxBytes` nhỏ hơn nội dung → `too_large`
  - `zip-layout.spec.ts`: starter `initial/main.cpp`, `initial/charging.h` → `fileCount 2`; 201 file → `LayoutError`; nhóm `io` hợp lệ (`cases/sample/{args,input.txt,expected}`, `cases/usage/{expected,exit_code}`) → `caseNames ['sample','usage']`; lỗi (thiếu `expected`, `cases/a/out`, tên case `a b`, `args` hai dòng, `exit_code` `120` và `300` (`119` hợp lệ), có `src/` ở `io`, 0 case) → `LayoutError` có tên case; `driver` có `src/driver.cpp` → ok; `driver` có `args` hoặc thiếu `src/` → `LayoutError`
- [ ] **Step 2: Chạy `npx jest src/modules/check-config/zip src/test-helpers/make-zip`** — Expected: FAIL
- [ ] **Step 3: Viết bốn file nguồn**
- [ ] **Step 4: Chạy lại** — Expected: PASS
- [ ] **Step 5: Commit** — `git add -- backend/src/modules/check-config/zip-reader.ts backend/src/modules/check-config/zip-reader.spec.ts backend/src/modules/check-config/zip-layout.ts backend/src/modules/check-config/zip-layout.spec.ts backend/test/helpers/make-zip.ts backend/src/test-helpers/make-zip.spec.ts && git commit -m "feat(backend): inspect uploaded zip layouts without extracting them" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/check-config/zip-reader.ts backend/src/modules/check-config/zip-reader.spec.ts backend/src/modules/check-config/zip-layout.ts backend/src/modules/check-config/zip-layout.spec.ts backend/test/helpers/make-zip.ts backend/src/test-helpers/make-zip.spec.ts`

### Task 3: Field `Assignment`, cấu hình, `GET/PUT /assignments/:id/check-config`

**Files:**
- Modify: `backend/src/model/schemas/assignment.schema.ts` (thêm `compileCommand: string | null` mặc định `null`; `submitFiles: string[]` mặc định `[]`; `rules: {allowedIncludes: string[]; bannedPatterns: string[]}` mặc định hai mảng rỗng, `_id: false`; `currentStarterId: ObjectId | null` mặc định `null`; `starterVersionSeq: number` mặc định 0), `backend/src/app.module.ts` (import `CheckConfigModule`), `backend/.env.example` (tên `TEST_ZIP_MAX_BYTES`, `TEST_ZIP_MAX_ENTRIES`, `TEST_ZIP_MAX_UNCOMPRESSED_BYTES`)
- Create: `backend/src/config/check-config.ts`, `backend/src/config/check-config.spec.ts`, `backend/src/model/dtos/check-config/updateCheckConfig.dto.ts`, `backend/src/modules/check-config/check-config.module.ts`, `check-config.controller.ts`, `check-config.service.ts`, `check-config.controller.spec.ts` (cùng thư mục module)

**Interfaces:**
- Consumes: Task 1; `AssignmentAccess`, `AssignmentManageGuard`, `AuthUser` (`assignment-access.ts`); `AssignmentModule` (xuất `AssignmentAccess`, `AiModule`); `StorageModule`; `AuthJwtGuard`, `RolesGuard`, `@Roles` như `assignment.controller.ts`
- Produces (Task 4, 5; m4d):
  - `export interface CheckConfigLimits { testZipMaxBytes: number; zipMaxEntries: number; zipMaxUncompressedBytes: number }`; `export const CHECK_CONFIG_LIMITS = 'CHECK_CONFIG_LIMITS'`; `export function resolveCheckConfigLimits(env = process.env): CheckConfigLimits` (mặc định 10485760, 2000, 20971520; biến hỏng → `Error` chỉ nêu tên biến, như `resolveAiServiceConfig`); `export function zipUploadLimits(cfg)` (C-3)
  - `export interface StarterView { documentId: string; filename: string; size: number; version: number; createdAt: Date }`; `export interface CheckConfigView { assignmentId: string; compileCommand: string | null; submitFiles: string[]; rules: CheckRules; starter: StarterView | null; ready: boolean }`
  - `CheckConfigService.view(assignment: Assignment): Promise<CheckConfigView>`; `update(assignment: AssignmentDocument, dto: UpdateCheckConfigDto): Promise<CheckConfigView>`
  - `CheckConfigModule` export `CheckConfigService` (m4d dùng `view` để biết `ready`)
  - `UpdateCheckConfigDto`: `compileCommand: string | null` (`@ValidateIf((o) => o.compileCommand !== null) @IsString() @MaxLength(COMPILE_COMMAND_MAX_LENGTH)`), `submitFiles: string[]` (`@IsArray() @IsString({each: true})`), `rules` (`@ValidateNested() @Type(() => RulesDto)`, hai mảng chuỗi); luật ngữ nghĩa ở service bằng Task 1
- Route: `GET /assignments/:id/check-config` (`AuthJwtGuard`; `access.findVisible`), `PUT /assignments/:id/check-config` (`AuthJwtGuard, RolesGuard, AssignmentManageGuard`, `@Roles(Role.LECTURE, Role.ADMIN)`)

- [ ] **Step 1: Viết test**
  - `check-config.spec.ts`: mặc định đúng; `TEST_ZIP_MAX_BYTES=abc` → lỗi chỉ có tên biến
  - `check-config.controller.spec.ts` (boot theo mẫu `spec-version.controller.spec.ts`):
    - `matches browser-contract/check-config-view.json` — seed bài `65f0c0ffee000000000b0001` (`status: 'open'`, cấu hình và `currentStarterId` của F-M4-5) và `DocumentFile` starter tương ứng; `GET` bằng cookie sinh viên → `toEqual(readContractJson('browser-contract/check-config-view.json'))`
    - bài `draft` + sinh viên → 404; bài mới → `compileCommand null`, `submitFiles []`, `starter null`, `ready false`
    - `PUT` bằng giảng viên của bài với thân hợp lệ → 200, `ready true`, bản ghi trong `assignmentModel.docs` đổi
    - `PUT` với `compileCommand: "g++ a.cpp"` → 400 `invalid_compile_command`; `submitFiles: ["a.exe"]` → 400 `invalid_submit_files`; `rules.bannedPatterns: ["rule:x"]` → 400 `invalid_rules`; thiếu `rules` → 400 (ValidationPipe)
    - `PUT` bằng sinh viên → 403; giảng viên bài khác → 403
    - `compileCommand: null` → 200, `ready false`
- [ ] **Step 2: Chạy `npx jest src/config/check-config src/modules/check-config/check-config`** — Expected: FAIL
- [ ] **Step 3: Viết schema, cấu hình, DTO, module, service, controller; sửa `app.module.ts`, `.env.example`**
- [ ] **Step 4: Chạy lại** — Expected: PASS; `npx jest src/modules/assignment` vẫn PASS (F8 không đổi)
- [ ] **Step 5: Commit** — `git add -- backend/src/model/schemas/assignment.schema.ts backend/src/app.module.ts backend/.env.example backend/src/config/check-config.ts backend/src/config/check-config.spec.ts backend/src/model/dtos/check-config/updateCheckConfig.dto.ts backend/src/modules/check-config/check-config.module.ts backend/src/modules/check-config/check-config.controller.ts backend/src/modules/check-config/check-config.service.ts backend/src/modules/check-config/check-config.controller.spec.ts && git commit -m "feat(backend): let lecturers configure self-check per assignment" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/model/schemas/assignment.schema.ts backend/src/app.module.ts backend/.env.example backend/src/config/check-config.ts backend/src/config/check-config.spec.ts backend/src/model/dtos/check-config/updateCheckConfig.dto.ts backend/src/modules/check-config/check-config.module.ts backend/src/modules/check-config/check-config.controller.ts backend/src/modules/check-config/check-config.service.ts backend/src/modules/check-config/check-config.controller.spec.ts`

### Task 4: File khung `PUT/DELETE /assignments/:id/starter`

**Files:**
- Create: `backend/src/modules/check-config/starter.service.ts`, `backend/src/modules/check-config/starter.controller.spec.ts`
- Modify: `backend/src/modules/check-config/check-config.controller.ts`, `check-config.module.ts` (`MulterModule.registerAsync` với `zipUploadLimits`, C-3), `backend/src/modules/assignment/spec-version.service.ts` (chỉ thêm `export` trước `function decodeFilename`, C-6)

**Interfaces:**
- Consumes: Task 2 (`inspectStarter`, `ZipError`, `LayoutError`), Task 3; `FileStorage.save/delete`; `decodeFilename`
- Produces (m4d Task 4): `StarterService.upload(user: AuthUser, assignment: AssignmentDocument, file: Express.Multer.File): Promise<StarterView>`; `remove(assignment): Promise<void>`; `DocumentFile` starter: `{courseId, filename, url: '', mimetype: 'application/zip', size, userId, assignmentId, kind: 'starter', version, storageId}` (không `format`, không `ingestStatus`); `Assignment.currentStarterId` trỏ bản mới nhất

**Luật:** không có `file` → 400 `invalid_zip`; `ZipError`/`LayoutError` → 400 `invalid_zip` (message nêu lý do); `storage.save(filename, data, {assignmentId, kind: 'starter'})` → `findOneAndUpdate({_id: assignment._id}, {$inc: {starterVersionSeq: 1}}, {new: true})` (như `SpecVersionService.upload`; `findByIdAndUpdate` của `fakeModel` không hiểu toán tử) → `fileModel.create` → `currentStarterId`; lỗi sau khi đã lưu GridFS → `storage.delete` rồi ném lại. `DELETE` → `currentStarterId = null`, file và `DocumentFile` giữ lại (D21) → 204.

- [ ] **Step 1: Viết `starter.controller.spec.ts`**
  - zip hợp lệ (`makeZip` gốc `initial/`) → 200 `StarterView` `version 1`; lần hai → `version 2`, `currentStarterId` là bản mới; `GET check-config` có `starter` mới
  - zip có `../x` → 400 `invalid_zip`, `FakeFileStorage.files.size` không đổi, không `DocumentFile` mới (Review Focus 1)
  - zip có `__MACOSX/` và `.DS_Store` → 200 (Review Focus 2)
  - file lớn hơn `testZipMaxBytes` (boot với 1.024) → 413
  - `fileModel.create` ném → file GridFS vừa lưu bị xoá, 500
  - `DELETE` → 204; `GET check-config` có `starter null`; file vẫn trong `FakeFileStorage.files`
  - sinh viên `PUT` → 403
  - spec version list (`GET /assignments/:id/spec-versions`) không lẫn file starter
- [ ] **Step 2: Chạy `npx jest src/modules/check-config/starter`** — Expected: FAIL
- [ ] **Step 3: Viết service, route; sửa module, export `decodeFilename`**
- [ ] **Step 4: Chạy lại; `npx jest src/modules/assignment`** — Expected: PASS
- [ ] **Step 5: Commit** — `git add -- backend/src/modules/check-config/starter.service.ts backend/src/modules/check-config/starter.controller.spec.ts backend/src/modules/check-config/check-config.controller.ts backend/src/modules/check-config/check-config.module.ts backend/src/modules/assignment/spec-version.service.ts && git commit -m "feat(backend): upload and detach the starter kit of an assignment" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/check-config/starter.service.ts backend/src/modules/check-config/starter.controller.spec.ts backend/src/modules/check-config/check-config.controller.ts backend/src/modules/check-config/check-config.module.ts backend/src/modules/assignment/spec-version.service.ts`

### Task 5: `TestGroup` và route nhóm test

**Files:**
- Create: `backend/src/model/schemas/testGroup.schema.ts`, `backend/src/model/dtos/check-config/testGroup.dto.ts`, `backend/src/modules/check-config/test-group.service.ts`, `backend/src/modules/check-config/test-group.controller.spec.ts`
- Modify: `backend/src/modules/check-config/check-config.controller.ts`, `check-config.module.ts` (thêm model `TestGroup`; export `TestGroupService`)
- Giới hạn C2: mỗi bài tối đa 50 nhóm (`MAX_TEST_GROUPS = 50`); trần cả lượt C6, cộng mọi nhóm của bài: `MAX_TOTAL_CASES = 200`, `MAX_TOTAL_UNCOMPRESSED_BYTES = 104_857_600`

**Interfaces:**
- Consumes: Task 1–4
- Produces (m4d Task 4; M5):
  - `TestGroup` (`@Schema({timestamps: true, collection: 'testgroups'})`): `assignmentId` (ObjectId, bắt buộc), `name`, `visibility` (`public`|`hidden`, mặc định `public`), `kind` (`io`|`driver`), `compileCommand: string | null` (mặc định `null`), `compare` (`exact`|`trim`), `storageId`, `filename`, `size`, `sha256`, `caseNames: string[]`, `uncompressedSize: number` (không có trong `TestGroupView`), `createdBy` (ObjectId); index `{assignmentId: 1, createdAt: 1}`
  - `export interface TestGroupView` đúng C9; `TestGroupService.list(user, assignment): Promise<TestGroupView[]>` (người không `canManage` chỉ thấy `public`); `create(user, assignment, file, dto)`; `update(assignment, groupId, dto)`; `replaceFile(user, assignment, groupId, file)`; `remove(assignment, groupId)`; `publicGroups(assignmentId: string): Promise<TestGroup[]>` (m4d dùng cho bản chụp); `toView(group, assignment)` với `effectiveCompileCommand = group.compileCommand ?? assignment.compileCommand`
  - DTO: `CreateTestGroupDto {name (1..100), kind, compare, compileCommand?, visibility?}` (field multipart là chuỗi; `compileCommand` `@MaxLength(COMPILE_COMMAND_MAX_LENGTH)`, rỗng coi như không có); `UpdateTestGroupDto {name?, compare?, compileCommand?: string | null}`

**Luật:** bài đã có 50 nhóm → 400 `invalid_test_group`; `visibility = "hidden"` → 400 `visibility_not_supported` (D17); `compileCommand` có → `requireCompileCommand`; `kind = "driver"` không có `compileCommand` → 400 `invalid_test_group` (C-4), và `PATCH` với `compileCommand` là `null` hay rỗng trên nhóm `driver` cũng vậy (`PATCH` không gửi field này thì giữ lệnh cũ); `create` và `replaceFile` cộng `caseNames.length`, `uncompressedSize` của các nhóm khác với nhóm mới, vượt trần → 400 `invalid_test_group` nêu trần, không lưu file (hai request đồng thời có thể cùng lọt; `runner` kiểm lại, m4b Task 6); `inspectTestGroup` lỗi `ZipError` → `invalid_zip`, `LayoutError` → `invalid_test_group` (message của lỗi); lưu GridFS `{assignmentId, kind: 'test-group'}`, `sha256` của zip bằng `crypto.createHash('sha256')`; `PUT …/file` thay `storageId`, `filename`, `size`, `sha256`, `caseNames`, `uncompressedSize` (file cũ giữ, D21); tìm nhóm bằng `{_id: groupId, assignmentId}`, không có hoặc id sai dạng → 404.

- [ ] **Step 1: Viết `test-group.controller.spec.ts`**
  - `matches browser-contract/test-groups.json` — seed bài và nhóm theo F-M4-6 (`compileCommand: null`, bài có lệnh); `GET` bằng sinh viên → `toEqual(readContractJson('browser-contract/test-groups.json'))`
  - `POST` nhóm `io` hợp lệ → 201, `caseNames` đã sắp, `sha256` 64 hex, file có trong `FakeFileStorage`
  - bài có sẵn 50 nhóm (chèn thẳng) → `POST` 400 `invalid_test_group`, không lưu file
  - `visibility=hidden` → 400 `visibility_not_supported`; bố cục sai → 400 `invalid_test_group`, message có tên case; `driver` thiếu `compileCommand` → 400 `invalid_test_group`; `compileCommand` sai → 400 `invalid_compile_command`
  - nhóm `hidden` chèn thẳng vào model: sinh viên không thấy, giảng viên thấy (Review Focus 3); sinh viên `POST` → 403
  - bài có nhóm 150 case (chèn thẳng) → `POST` nhóm 51 case 400 `invalid_test_group`, 50 case 201; `PUT …/file` thay chính nhóm 150 case bằng 200 case khi chỉ có nó → 200; tổng `uncompressedSize` vượt trần → 400; không case nào trong số bị từ chối để lại file
  - `compileCommand` 1.500 ký tự hợp lệ qua multipart → 201; 2.001 → 400
  - nhóm `driver`: `PATCH {compileCommand: null}` và `""` → 400 `invalid_test_group`, bản ghi không đổi; `PATCH {name}` → 200, lệnh giữ nguyên
  - nhóm `io`: `PATCH {compileCommand: null}` → `effectiveCompileCommand` bằng lệnh của bài; `PATCH {name: ""}` → 400
  - `PUT …/file` đổi `caseNames`; `PUT` với `groupId` của bài khác → 404, nhóm kia không đổi (Review Focus 4)
  - tên file `Bộ test.zip` gửi dạng UTF-8 → `filename == "Bộ test.zip"` (Review Focus 5)
  - `DELETE` → 204, `GET` không còn nhóm, file GridFS vẫn còn
- [ ] **Step 2: Chạy `npx jest src/modules/check-config/test-group`** — Expected: FAIL
- [ ] **Step 3: Viết schema, DTO, service, route**
- [ ] **Step 4: Chạy verify của Global Constraints** — Expected: PASS
- [ ] **Step 5: Commit** — `git add -- backend/src/model/schemas/testGroup.schema.ts backend/src/model/dtos/check-config/testGroup.dto.ts backend/src/modules/check-config/test-group.service.ts backend/src/modules/check-config/test-group.controller.spec.ts backend/src/modules/check-config/check-config.controller.ts backend/src/modules/check-config/check-config.module.ts && git commit -m "feat(backend): manage public test groups of an assignment" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/model/schemas/testGroup.schema.ts backend/src/model/dtos/check-config/testGroup.dto.ts backend/src/modules/check-config/test-group.service.ts backend/src/modules/check-config/test-group.controller.spec.ts backend/src/modules/check-config/check-config.controller.ts backend/src/modules/check-config/check-config.module.ts`

---

## Self-review

- **Phủ spec:** `Assignment.compileCommand/submitFiles/rules` mục 6.1 (Task 3); `DocumentFile` `kind = starter` mục 6.1, `initial.zip` mục 8 (Task 4); `TestGroup` mục 6.1 (Task 5); hai dạng nhóm và định dạng zip mục 11.1 (Task 2, 5); quyền giảng viên của bài mục 7.2 (Task 3–5); "regex hay cây cú pháp" mục 21 — NestJS chỉ kiểm cú pháp quy định, S1 thật ở `runner`.
- **Hợp đồng:** C7 cùng bảng với Python; C8 cùng regex; C9 năm route đầu + bốn route nhóm test; F-M4-5, F-M4-6 có test `toEqual`; F8 của M1 không đổi (D27).
- **Nhất quán kiểu:** `CheckConfigView`, `StarterView`, `TestGroupView`, `TestGroupService.publicGroups`, `CheckConfigService.view`, `CHECK_CONFIG_LIMITS` dùng cùng tên ở m4d.
- **Review Focus:** 5 mục có test ở Task 2, 4, 5.
