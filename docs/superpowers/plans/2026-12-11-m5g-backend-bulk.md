# M5g: Tải cả lớp bằng một file zip (Implementation Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Giảng viên tải lên một file zip; mỗi thư mục cấp một là bài của một sinh viên. Mỗi bài thành một bài nộp `source: "bulk"`, chạy S1–S4 và S6, chạy S5 chỉ khi giảng viên xác nhận được phép. Bản đánh giá của các bài này không công bố được.

**Architecture:** Đọc zip bằng bộ đọc sẵn có của M4 (`listZip`, `readEntry`), mở rộng một tuỳ chọn cho tên có dấu; không file nào ghi ra đĩa. `BulkUploadService` dùng lại hàm thuần của m5f (bản chụp, dòng danh tính, khoá chống chạy lại) và tạo bài tuần tự.

**Tech Stack:** NestJS 10, multer (có sẵn), jest + supertest, Node `zlib`. Không thêm dependency.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md): mục 11.3, 12.1, 21. Hợp đồng H4, H6: [hợp đồng M5](2026-12-11-m5-contracts.md). Quyết định D9, D20, D32, D35: [chỉ mục M5](2026-12-11-m5-index.md).

## Global Constraints

- **Lane `backend`.** Chỉ tạo, sửa file dưới `backend/`; cần sửa ngoài thì ghi "Needs integration: <file> <thay đổi>" vào báo cáo. Không đọc code `ai/`, `frontend/`; hợp đồng giữa lane chỉ ở [hợp đồng M5](2026-12-11-m5-contracts.md) và [fixture M5](2026-12-11-m5-fixtures.md). Luật chung: [chỉ mục M5](2026-12-11-m5-index.md).
- **Commit** đúng một lệnh ghi ở bước Commit của từng task: `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`. Đường dẫn có `(` hoặc `[` để trong nháy đơn. File xoá bằng `rm` rồi `git add -- <path>`. Không `git add -A`/`.`, không `git stash`/`reset`/`checkout -- <path>`, không push, không đổi nhánh, không merge. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá lock.
- **Tên của M4 và M2:** bảng "Cần từ mốc trước" lấy từ code đã có và plan M4. Trước task đầu tiên, `grep` từng tên trong code; chỗ nào khác thì dùng tên thật của code và ghi vào báo cáo, không tạo bản thứ hai.
- **Dữ liệu:** không tên, MSSV, bài thật; tên giả "Sinh Viên Mẫu", mã `0000001`. Không in giá trị trong `env.txt`, `.env*`. Log chỉ có id, mã, số đếm, `studentRef`: không code sinh viên, không nội dung test, không nhận xét. Không gọi nhà cung cấp LLM thật.
- **Test:** `$MONGO_ENV` là `MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1`. jest chỉ chạy `src/**/*.spec.ts`; test HTTP theo mẫu `backend/src/modules/submission/submission.controller.spec.ts` (supertest, `fakeModel`, `FakeFileStorage`, `startFakeAiServer`, `authCookie`); `fakeModel` không có index unique nên mọi test tranh chấp dùng `describeMongo` + `randomDbName`. Mongo đã chạy sẵn, không `up`/`stop`/`down`.
- Lỗi nghiệp vụ qua `apiError`; 400 của `ValidationPipe`, 403 của guard và 413 của multer giữ thân mặc định của Nest (D47). Không thêm dependency.
- **Verify:** `cd backend && npx eslint "{src,apps,libs,test}/**/*.ts" && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npm test && npm run build`.
- Sau m5f2.
- `studentLabel` (tên thư mục) là dữ liệu cá nhân: không vào request sang `ai-api`, log, message lỗi.

## Cần từ mốc trước

| Nguồn | Tên |
|---|---|
| m4c (code) | `listZip(data, limits)`, `readEntry(data, entry, maxBytes)`, `ZipError.reason`, `ZipLimits`, `ZipEntry` (`backend/src/modules/check-config/zip-reader.ts`); `makeZip(entries, opts)` (`backend/test/helpers/make-zip.ts`: `method`, `symlinks`, `encrypted`, `declaredSize`; đã bật cờ tên UTF-8) |
| m5f | `piiTermsFromLabel`, `findPiiLines`, `buildAssessmentSnapshot`, `buildOutcomeRequest`; `ASSESSMENT_CONFIG`, `AssessmentConfig`, `resolveAssessmentConfig`; `Submission.studentLabel`, `llmReviewAllowed`, `redactedLines`; luật `assessment_not_ready` và công thức `dedupeKey` (Task 3) |
| m5f2 | `AssessmentReviewService.release` trả `bulk_not_releasable` (Task 6); đồng bộ job khi đọc (Task 5) |
| m4d | `sha256Hex`, `canonicalJson`, `contentKeyOf`; `AiClientService.createAssessment`; `SelfCheckConfig.studentRefSecret` |
| M1 (code) | `AssignmentAccess.findManageable`; `FileStorage`; `AiServiceUnavailableError`; `hmacRef(secret, value)` (`backend/src/common/hmac-ref.ts`); `apiError` |

## Review Focus

1. Zip có `../x`, đường tuyệt đối, `\\`, mục mã hoá, symlink → 400 `invalid_zip`, không bài nào được tạo → test ở Task 1, 2.
2. Zip bomb (khai báo quá lớn, quá nhiều mục, hoặc khai báo nhỏ mà giải nén ra lớn) → `zip_limits_exceeded` hoặc bỏ thư mục đó, không bao giờ giải nén quá `maxFileBytes` một file → test ở Task 2.
3. Rác (`__MACOSX/`, `.DS_Store`, file ngoài `submitFiles`), file nằm sâu `sv-02/src/charging.cpp`, tên tiếng Việt dạng NFD → test ở Task 1, 2.
4. Tải lại cùng zip sau khi sửa một bài → bài cũ `reused`, bài sửa tạo mới, `studentRef` của thư mục giữ nguyên → test ở Task 3.
5. Tên thư mục là danh tính: không có trong request sang `ai-api`, không trong log; dòng code chứa nó nằm trong `redactedLines` → test ở Task 3.
6. `ai-api` tắt giữa chừng với 200 bài → không chờ hết giờ 200 lần; bài còn `queued` và được gửi lại khi đọc danh sách → test ở Task 3.

## Cấu trúc file

| Path | Trách nhiệm | Task |
|---|---|---|
| `backend/src/modules/check-config/zip-reader.ts` | Tuỳ chọn tên UTF-8 | 1 |
| `backend/src/modules/bulk/bulk-zip.ts` | Gom thư mục thành bài, có giới hạn | 2 |
| `backend/src/modules/bulk/bulk-upload.service.ts`, `backend/src/config/assessment.ts` | `studentRef`, tạo bài | 3 |
| `backend/src/modules/bulk/{bulk.controller,bulk.module}.ts`, `backend/src/app.module.ts` | Route | 4 |

---

### Task 1: Bộ đọc zip nhận tên có dấu

**Files:**
- Modify: `backend/src/modules/check-config/zip-reader.ts`, `backend/src/modules/check-config/zip-reader.spec.ts`

**Interfaces:**
- Produces: `listZip(data: Buffer, limits: ZipLimits, opts?: {unicodeNames?: boolean}): ZipEntry[]`. Không truyền `opts` thì hành vi và mọi test M4 giữ nguyên. Với `unicodeNames: true`:
  - giải mã tên bằng `new TextDecoder('utf-8', {fatal: true})`, bất kể cờ bit 11 (nhiều công cụ ghi UTF-8 mà không bật cờ); byte không phải UTF-8 → `ZipError('unsafe_path')`;
  - mỗi đoạn tên khớp `/^[^\p{C}\\:]{1,255}$/u`, khác `.` và `..`; đoạn rỗng (đường tuyệt đối, `//`) bị từ chối. Tên này không bao giờ thành đường dẫn trên đĩa, nên nới chữ không mở lỗ path traversal.

- [ ] **Step 1: Thêm test vào `zip-reader.spec.ts`**: `{unicodeNames: true}` với `Nguyễn Văn Mẫu (2)/charging.cpp` → đọc được đúng tên; không có option → vẫn `unsafe_path`; có option mà `../x`, `/abs/x`, `a//b`, `sv/a\\b.cpp`, tên chứa `\u0000` → `unsafe_path`; tên có byte `0xff` (sửa trực tiếp vào buffer của `makeZip`) → `unsafe_path`; `__MACOSX/…` vẫn bị bỏ qua.
- [ ] **Step 2: Chạy `cd backend && npx jest src/modules/check-config/zip-reader.spec.ts -i`** — Expected: FAIL ở ca tên có dấu
- [ ] **Step 3: Sửa `zip-reader.ts`**
- [ ] **Step 4: Chạy lại cả `src/modules/check-config`** — Expected: PASS, test cũ không sửa
- [ ] **Step 5: Commit**

```bash
git add -- backend/src/modules/check-config/zip-reader.ts backend/src/modules/check-config/zip-reader.spec.ts && git commit -m "feat(backend): let the zip reader accept unicode names on request" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/check-config/zip-reader.ts backend/src/modules/check-config/zip-reader.spec.ts
```

### Task 2: Gom zip thành bài của từng sinh viên

**Files:**
- Create: `backend/src/modules/bulk/bulk-zip.ts`, `backend/src/modules/bulk/bulk-zip.spec.ts`

**Interfaces:**
- Consumes: `listZip` với `unicodeNames` (Task 1), `readEntry`
- Produces:
  - `interface BulkZipLimits extends ZipLimits { maxFileBytes: number; maxStudents: number }`
  - `class BulkZipError extends Error { code: 'invalid_zip' | 'zip_limits_exceeded' | 'no_student_folders' }`
  - `interface StudentFolder { label: string; files: {name: string; content: Buffer}[]; skipReason: 'no_files' | 'file_too_large' | 'duplicate_file' | 'too_many_students' | 'label_too_long' | null }`
  - `readClassZip(zip: Buffer, submitFiles: string[], limits: BulkZipLimits): StudentFolder[]`:
    1. `ZipError` `too_many_entries`, `too_large` → `zip_limits_exceeded`; mọi `reason` khác → `invalid_zip`.
    2. Bỏ mục ở gốc zip (tên không có `/`) và mục có một đoạn bắt đầu bằng `.`.
    3. `label` = đoạn đầu, `normalize('NFC').trim()`, **không cắt**. Hai thư mục chỉ gộp khi trùng trọn `label`. Dài hơn 100 ký tự → bỏ thư mục đó, `label_too_long`: cắt rồi gộp có thể trộn bài của hai sinh viên. `skipped[].label` của mục này chỉ mang 100 ký tự đầu và `…` để hiển thị.
    4. Chỉ xét mục có tên cuối thuộc `submitFiles`. Hai mục trùng tên cuối trong một thư mục → `duplicate_file`. `entry.size > maxFileBytes`, hoặc `readEntry(zip, entry, maxFileBytes)` ném `too_large` → `file_too_large`. `readEntry` ném lý do khác → cả zip `invalid_zip`. Cộng dồn số byte **thật** đã đọc, vượt `maxUncompressedBytes` → `zip_limits_exceeded`: cỡ khai trong mục lục có thể nói dối.
    5. Thiếu một file của `submitFiles` → `no_files`. File rỗng coi như thiếu.
    6. Xếp theo `label` (so mã điểm, không theo locale); từ thư mục thứ `maxStudents + 1` → `too_many_students`, không đọc nội dung. Không thư mục nào → `no_student_folders`.

- [ ] **Step 1: Viết `bulk-zip.spec.ts`** (zip dựng bằng `makeZip`, `submitFiles = ["charging.cpp"]`)
  - `0000001_Sinh_Vien_Mau/charging.cpp` và `sv-02/src/charging.cpp` → hai bài, nội dung đúng, `skipReason == null`.
  - Rác: `__MACOSX/sv-02/._charging.cpp`, `sv-02/.DS_Store`, `sv-02/.git/charging.cpp`, `readme.txt` ở gốc, `sv-02/notes.txt` → đều bị bỏ (Review Focus 3).
  - `sv-03/main.cpp` → `no_files`; `sv-04/a/charging.cpp` cùng `sv-04/b/charging.cpp` → `duplicate_file`.
  - Thư mục viết ở dạng NFD → `label` dạng NFC.
  - Hai thư mục 101 ký tự giống nhau ở 100 ký tự đầu → hai mục `label_too_long`, không gộp, không đọc nội dung; đúng 100 ký tự → nhận.
  - `../evil/charging.cpp`, mục `encrypted`, mục `symlinks`, `Buffer.from("not a zip")` → `invalid_zip` (Review Focus 1).
  - 3 mục với `maxEntries: 2`; khai báo 10 MB với `maxUncompressedBytes` 1 MB → `zip_limits_exceeded`. Mục khai báo 10 byte mà giải nén ra 2 MB, `maxFileBytes` 1 MB → thư mục đó `file_too_large`, thư mục khác vẫn đọc. Ba mục khai 10 byte, mỗi mục giải nén 400 KB, `maxFileBytes` 1 MB, `maxUncompressedBytes` 1 MB → `zip_limits_exceeded` (Review Focus 2).
  - `maxStudents: 1` với hai thư mục → bài thứ hai `too_many_students`. Zip chỉ có file ở gốc → `no_student_folders`.
- [ ] **Step 2: Chạy `cd backend && npx jest src/modules/bulk -i`** — Expected: FAIL (`Cannot find module './bulk-zip'`)
- [ ] **Step 3: Viết `bulk-zip.ts`**
- [ ] **Step 4: Chạy lại** — Expected: PASS
- [ ] **Step 5: Commit**

```bash
git add -- backend/src/modules/bulk/bulk-zip.ts backend/src/modules/bulk/bulk-zip.spec.ts && git commit -m "feat(backend): group a class zip into one submission per folder" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/bulk/bulk-zip.ts backend/src/modules/bulk/bulk-zip.spec.ts
```

### Task 3: Tạo bài nộp cho cả lớp

**Files:**
- Create: `backend/src/modules/bulk/bulk-upload.service.ts`, `backend/src/modules/bulk/bulk-upload.spec.ts`
- Modify: `backend/src/config/assessment.ts`, `backend/src/config/assessment.spec.ts`, `backend/.env.example`

**Interfaces:**
- Consumes: Task 2; bảng "Cần từ mốc trước"
- Produces:
  - `AssessmentConfig` thêm năm field (D27), giá trị sai thì `Error` nêu tên biến: `bulkMaxBytes` (`BULK_MAX_BYTES`, 20971520), `bulkMaxEntries` (`BULK_MAX_ENTRIES`, 2000), `bulkMaxUncompressedBytes` (`BULK_MAX_UNCOMPRESSED_BYTES`, 52428800), `bulkMaxStudents` (`BULK_MAX_STUDENTS`, 200), `bulkMaxFileBytes` (`BULK_MAX_FILE_BYTES`, 262144, bằng trần file nộp của M4 vì `runner` cũng chặn ở đó).
  - `bulkStudentRef(assignmentId, label, secret): string` = `hmacRef(secret, assignmentId + ":bulk:" + label)`, `label` đã NFC (D9).
  - `BulkUploadService.upload(user, assignmentId, zip: Buffer, llmReviewAllowed: boolean, requestId): Promise<BulkUploadResult>`:
    1. `findManageable` (404, 403) → `assessment_not_ready` như m5f Task 3 → `readClassZip`.
    2. Dựng bản chụp **một lần** với `llmReviewAllowed`.
    3. Duyệt tuần tự từng bài không bị bỏ. Bài `bulk` mới nhất cùng `studentRef` có cùng `contentKey` và chưa `failed` → `reused += 1`. Ngược lại lưu file, tạo `Submission {mode: 'assessment', source: 'bulk', studentRef, studentLabel: label, uploadedBy: userId, llmReviewAllowed, redactedLines: findPiiLines(files, piiTermsFromLabel(label)), files, snapshot, snapshotHash, contentKey, dedupeKey, status: 'queued'}` với `dedupeKey = sha256Hex([studentRef, assignmentId, 'bulk', contentKey, <id bài bulk mới nhất trước đó, hoặc ''>].join(':'))` (có `contentKey`, vì bài cả lớp không bị giới hạn số lần hay "mỗi lúc một bài"); `code === 11000` → xoá file vừa lưu, tính `reused` (hai lần tải song song).
    4. Gửi `createAssessment(buildOutcomeRequest(...), requestId)`. Lần `AiServiceUnavailableError` đầu tiên → log `warn` một lần, **ngừng gọi** cho các bài còn lại của lượt này; chúng ở `queued`, `jobId null`.
    5. Log một dòng `{assignmentId, created, reused, skipped}`, không có `label`.
  - Lỗi ở một bài (lưu file, ghi DB) → ném lỗi, các bài trước giữ nguyên; tải lại cùng zip thì chúng thành `reused`. Client nhận 500 không kèm số đếm, nên trang nhắc tải lại cùng tệp (m5h Task 4).

- [ ] **Step 1: Thêm vào `assessment.spec.ts`** năm field (mặc định, giá trị sai). **Viết `bulk-upload.spec.ts`** (`fakeModel`, `FakeFileStorage`, `startFakeAiServer`)
  - Hai sinh viên, `llmReviewAllowed` `false` → `{created: 2, reused: 0, skipped: []}`; fake ai nhận hai request có `llmReviewAllowed: false`, `studentRef` khớp `^[A-Za-z0-9_-]{8,64}$`; thân request và mọi dòng log không chứa `"Sinh_Vien_Mau"` (Review Focus 5).
  - `0000001_Sinh_Vien_Mau/charging.cpp` có dòng `// 0000001` → `redactedLines["charging.cpp"]` chứa số dòng đó. Bài có `// Họ tên: Sinh Viên Mẫu` và `// MSSV: 0000001`, `llmReviewAllowed` `true` → đọc thân request mà fake ai nhận: `redactedLines` có cả hai dòng, thân không có `"Sinh Viên Mẫu"` hay nhãn thư mục (file chỉ đi bằng `storageId`).
  - Tải lại cùng zip → `{created: 0, reused: 2}`; sửa một bài → `{created: 1, reused: 1}`, `studentRef` không đổi (Review Focus 4). Đổi `llmReviewAllowed` → bài mới, vì bản chụp đổi.
  - `FakeFileStorage.save` ném lỗi ở bài thứ hai trong ba → lỗi lan ra, bài thứ nhất còn; tải lại cùng zip → `{created: 2, reused: 1}`.
  - Fake ai trả 503 với 5 bài → `created: 5`, fake ai nhận đúng một request; mọi bài `queued`, `jobId null` (Review Focus 6).
  - Thư mục bị bỏ → `skipped` có `label` và `reason`.
- [ ] **Step 2: Chạy `cd backend && npx jest src/config/assessment.spec.ts src/modules/bulk -i`** — Expected: FAIL
- [ ] **Step 3: Viết config, service**; `backend/.env.example` thêm năm tên biến
- [ ] **Step 4: Chạy lại** — Expected: PASS
- [ ] **Step 5: Commit**

```bash
git add -- backend/src/modules/bulk/bulk-upload.service.ts backend/src/modules/bulk/bulk-upload.spec.ts backend/src/config/assessment.ts backend/src/config/assessment.spec.ts backend/.env.example && git commit -m "feat(backend): create one assessment submission per student folder" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/bulk/bulk-upload.service.ts backend/src/modules/bulk/bulk-upload.spec.ts backend/src/config/assessment.ts backend/src/config/assessment.spec.ts backend/.env.example
```

### Task 4: Route tải cả lớp

**Files:**
- Create: `backend/src/modules/bulk/bulk.module.ts`, `backend/src/modules/bulk/bulk.controller.ts`, `backend/src/modules/bulk/bulk.controller.spec.ts`
- Modify: `backend/src/app.module.ts`, `backend/src/modules/submission/submission.service.ts` (giới hạn đồng bộ khi đọc danh sách), `backend/src/modules/submission/submission-list.spec.ts`

**Interfaces:**
- Consumes: Task 3
- Produces (H4):
  - `POST /assignments/:id/submissions/bulk`, `AuthJwtGuard`, multipart `file`; `llmReviewAllowed` là `true` chỉ khi bằng chuỗi `"true"`. Thành công 201 `BulkUploadResult`; `BulkZipError` → 400 `apiError(err.code, …)`; thiếu file → 400 `missing_files`.
  - Giới hạn multer `{fileSize: cfg.bulkMaxBytes + 1, files: 1}` lấy từ `ASSESSMENT_CONFIG`, cùng cách `submitUploadLimits` của M4; vượt → 413 thân mặc định (D32). Kiểm quyền trong service, sau khi đọc body: trần 20 MB cho người đã đăng nhập, như các route tải file khác.
  - `SubmissionService.list` đồng bộ tối đa 50 bài chưa kết thúc mỗi lần đọc, cũ nhất trước; phần còn lại chờ lần đọc sau (trang tự làm mới 5 giây). Không có trần này, đọc danh sách một lớp 200 bài gọi `ai-api` 200 lần.

- [ ] **Step 1: Viết `bulk.controller.spec.ts`**
  - Giảng viên tải zip hai bài → 201; `GET /assignments/:id/submissions?mode=assessment&source=bulk` → hai dòng có `studentLabel`; `source=student` → rỗng.
  - Bài bulk đã có bản đánh giá, đã `review` → `POST /assessments/:id/release` → 409 `bulk_not_releasable`.
  - `llmReviewAllowed=1` → request có `false`; `"true"` → `true`.
  - Sinh viên → 403; giảng viên của bài khác → 403; chưa đăng nhập → 401. Không trường hợp nào tạo bài.
  - Sinh viên `GET /submissions/:id` của bài bulk → 404. Người tải lên bị đổi vai trò thành `user` → 404 với bài và file, danh sách rỗng (D53).
  - Zip lớn hơn giới hạn → 413, thân không có `code`; zip hỏng → 400 `invalid_zip`.
  - `submission-list.spec.ts`: 60 bài chưa kết thúc → fake ai nhận tối đa 50 lời gọi mỗi lần đọc.
- [ ] **Step 2: Chạy `cd backend && npx jest src/modules/bulk src/modules/submission -i`** — Expected: FAIL (404)
- [ ] **Step 3: Viết controller, module, đăng ký trong `app.module.ts`; sửa `list`**
- [ ] **Step 4: Chạy verify của Global Constraints** — Expected: PASS, sạch
- [ ] **Step 5: Commit**

```bash
git add -- backend/src/modules/bulk/bulk.module.ts backend/src/modules/bulk/bulk.controller.ts backend/src/modules/bulk/bulk.controller.spec.ts backend/src/app.module.ts backend/src/modules/submission/submission.service.ts backend/src/modules/submission/submission-list.spec.ts && git commit -m "feat(backend): let lecturers upload a whole class as one zip" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/bulk/bulk.module.ts backend/src/modules/bulk/bulk.controller.ts backend/src/modules/bulk/bulk.controller.spec.ts backend/src/app.module.ts backend/src/modules/submission/submission.service.ts backend/src/modules/submission/submission-list.spec.ts
```

---

## Self-review

- **Phủ spec mục 11.3:** mỗi thư mục cấp một là một sinh viên (Task 2); `studentLabel` chỉ giảng viên thấy, chỉ `studentRef` đi sang AI và vào log (Task 3); mặc định S1–S4 và S6, S5 chỉ khi giảng viên xác nhận (Task 3, m5c `not_allowed`); không công bố (m5f2 Task 6, test ở Task 4). Mục 12.1: giới hạn body. Mục 21: ngưỡng là cấu hình.
- **Báo cáo lớp** dựng từ các bài này là việc của M6; M5 chỉ tạo, chấm và cho giảng viên duyệt.
