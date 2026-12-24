# M4 — hợp đồng giữa các lane (C1–C11)

> Phần của [chỉ mục M4](2026-12-11-m4-index.md). Fixture nguyên văn ở [2026-12-11-m4-fixtures.md](2026-12-11-m4-fixtures.md). Mọi mục dưới đây **chỉ thêm** so với K1–K10 của [chỉ mục M1](2026-12-11-m1-index.md): thêm route, thêm field tuỳ chọn, mở rộng kiểu `result` thành union theo `type`; không đổi tên, không bỏ, không đổi kiểu field nào của M1. Request vào `ai-api` vẫn `extra="forbid"` (K1); response model không `extra="forbid"`.

Field JSON camelCase. Lỗi của `ai-api`: `{code, message}` (K1). Lỗi nghiệp vụ NestJS: `{statusCode, code, message}` qua `apiError` (`backend/src/common/api-error.ts`, I7 của M1); 400 của `ValidationPipe` và 413 của multer giữ thân mặc định (`backend/node_modules/@nestjs/platform-express/multer/multer/multer.utils.js:11-12`, 413 không có `code`). Thời gian do `ai` sinh: `"2026-12-11T08:00:00Z"`; do NestJS sinh: `JSON.stringify(new Date(…))` có mili giây.

## C1. Route `ai-api` mới (K1: token dịch vụ, `X-Request-Id`)

| Route | Thân | Trả | Lỗi |
|---|---|---|---|
| `POST /v1/assessments` | `AssessmentRequest` (C2) | 202 `{jobId}`; gọi lại cùng `submissionId` → cùng `jobId` (C5) | 422 `invalid_request` (handler M1); 422 `hidden_tests_not_allowed` khi `mode = "self_check"` có nhóm `visibility = "hidden"` |
| `GET /v1/jobs/{jobId}`, `POST /v1/jobs/query` | như K3 | `JobView` (C4) | như K3 |
| `GET /v1/job-stats` | — | 200 `JobStatsView = {counts: [{type, status, count, oldestCreatedAt}]}`, chỉ cặp có `count > 0`, sắp theo `type` rồi `status` | 401 |

`ai-api` ghi `X-Request-Id` (đã kiểm ở `RequestIdMiddleware`, đọc qua `request_id_var`) vào `payload.requestId` của job để `runner` log cùng mã (spec mục 14).

## C2. `AssessmentRequest` (`extra="forbid"`)

`ObjectIdStr = ^[0-9a-f]{24}$`; `FileName = ^[A-Za-z0-9._-]{1,64}$`.

| Field | Kiểu, ràng buộc |
|---|---|
| `submissionId`, `assignmentId` | `ObjectIdStr` |
| `mode` | `"self_check"` \| `"assessment"` (M4 chỉ gửi `self_check`; `runner` chạy S1–S3 như nhau cho cả hai) |
| `studentRef` | `^[A-Za-z0-9_-]{8,64}$` |
| `files` | 1–10 phần tử `{name: FileName, storageId: ObjectIdStr, sha256: ^[0-9a-f]{64}$, size: 0..10485760}`; `name` không trùng; mọi `name` ∈ `submitFiles` |
| `starter` | `{storageId: ObjectIdStr, filename: 1..255}` \| `null`, mặc định `null` |
| `compileCommand` | chuỗi ≤ 2.000 ký tự, qua luật C7 |
| `submitFiles` | 1–10 `FileName`, không trùng, đuôi ∈ {`.cpp`, `.cc`, `.cxx`, `.h`, `.hpp`} |
| `rules` | `{allowedIncludes: IncludeSpec[] (≤ 100), bannedPatterns: BannedPattern[] (≤ 50)}`, mặc định cả hai rỗng (C8) |
| `testGroups` | ≤ 50 phần tử (tổng số case và tổng byte giải nén của mọi nhóm: C6 "Trần cho cả lượt") `{groupId: ObjectIdStr, name: 1..100, visibility: "public"\|"hidden", kind: "io"\|"driver", compileCommand (C7; NestJS đã thay bằng lệnh của bài khi nhóm không có), compare: "exact"\|"trim", storageId: ObjectIdStr}` |

## C3. `AssessmentResultView` (field `result` của `JobView` khi `type = "assessment"`)

```
{schemaVersion: 1, mode,
 summary: {rulesOk, compileOk, testsPassed, testsTotal, memoryClean: bool|null},
 rules: {ok, violations: [{code, file, line: int|null, detail}]},   // ≤ 100 vi phạm mỗi job: giữ 100 mục đầu theo thứ tự file rồi dòng (sửa sau review, 2026-12-23)
 compile: Build & {sanitizer: Build},
 tests: {groups: [{groupId, name, kind, visibility, status: "ran"|"skipped",
                   skippedReason: null|"rules_blocked"|"compile_failed"|"build_failed"|"job_time_limit",
                   build: Build|null, passed, total,
                   cases: [{name, verdict, exitCode: int|null, expectedExitCode, durationMs,
                            diff: {line, expected: str|null, actual: str|null}|null, stderr: str|null}]}],
         memory: {checked, detected, skippedReason: null|"rules_blocked"|"compile_failed"|"sanitizer_build_failed"
                                                |"run_incomplete"|"leak_check_unavailable",
                  findings: [{code, groupId, case, summary}]}},
 environment: {image, runTimeLimitMs, runMemoryMb, outputLimitBytes, sanitizerTimeFactor}}
Build = {ok, status: "ok"|"failed"|"time_limit"|"memory_limit"|"output_limit"|"skipped", exitCode: int|null, log, logTruncated}
```

- `rules.violations[].code`: `missing_file` (`line = null`, `detail` = tên file), `file_too_large`, `banned_include` (`detail` = đường include kèm dấu, ví dụ `<vector>`), `banned_pattern` (`detail` = mục C8 bị vi phạm, ví dụ `rule:no_main`), `analysis_timeout` (thêm sau review M4a-F1, 2026-12-23: file không phân tích xong trong 1.000 ms; `line = null`, `detail` = tên file). Mỗi `detail` ≤ 200 ký tự (cắt bớt). Trần 100 vi phạm áp dụng **sau khi** đã xét `rules_blocked` trên toàn bộ danh sách, và mọi mục `missing_file`/`file_too_large`/`analysis_timeout` được giữ trước các mục khác.
- `verdict` theo thứ tự ưu tiên khi nhiều điều cùng đúng: `time_limit` > `memory_limit` > `output_limit` > `runtime_error` (chết vì signal: mã thoát 129–192, hoặc không có mã thoát) > `wrong_exit_code` (mọi mã khác khác mong đợi, kể cả 255 của `return -1`) > `wrong_output` > `passed`. Ngoài thứ tự đó, `not_run` là case chưa chạy vì cả lượt hết giờ (C6): `exitCode = null`, `durationMs = 0`, tính là không đạt. Case `passed` khi output khớp theo `compare`, mã thoát bằng `expectedExitCode`, không vượt giới hạn (spec mục 11.1; D7).
- `cases` sắp theo tên case. `memory.findings[].code`: `memory_leak`, `memory_error`, `undefined_behavior`. Lượt sanitizer không bao giờ quyết định `verdict` (D8).
- Giới hạn cỡ (D16): `log` ≤ 8.192 byte (giữ phần đầu, `logTruncated`); `stderr` ≤ 1.024 byte và chỉ có khi `verdict ≠ passed`; `diff.expected`/`diff.actual` ≤ 200 ký tự; `diff`/`stderr` chỉ cho 20 case không đạt đầu tiên mỗi nhóm; `findings` ≤ 50, mỗi `summary` ≤ 300 ký tự.
- **Bộ nhớ:** một lượt sanitizer "kiểm xong" khi nó không quá giờ, không quá bộ nhớ, output không bị cắt, có mã thoát ngoài 129–192, và hoặc có finding, hoặc có mã thoát bằng mã thoát của lượt chạy thường cùng case. Riêng lượt mà stderr có `LeakSanitizer has encountered a fatal error` được tính là đã chạy tới hết nhưng phần dò rò rỉ hỏng (`leak_check_unavailable`), dù mã thoát là gì ngoài 129–192. (sửa 2026-12-24 sau review cuối: M4-FR-A1, trước đây mọi mã thoát ngoài 129–192 đều được tính, nên ASan không khởi động được, hoặc chương trình không chạy được, vẫn ra "sạch".) `memory.checked = true` khi ít nhất một lượt sanitizer chạy tới hết (kể cả khi riêng phần dò rò rỉ hỏng). `skippedReason` lấy lý do đầu tiên đúng: `rules_blocked` > `compile_failed` > `sanitizer_build_failed` (có bản sanitizer không dựng được) > `run_incomplete` (có case không có lượt sanitizer kiểm xong, kể cả không có case nào) > `leak_check_unavailable` (dò rò rỉ không chạy được) > `null` (mọi case đã kiểm xong). `summary.memoryClean`: `false` khi có finding; không finding thì `true` **chỉ khi** `skippedReason = null`; còn lại `null` = chưa đo được. Vì vậy `checked = true` có thể đi cùng `memoryClean = null`.
- Nhóm `hidden` không bao giờ có ở `self_check` (C1).

## C4. `JobView` (K3) thêm vào

- Thêm `submissionId: string | null` (job `ingestion` luôn `null`). `documentId` giữ `string | null` như K3 (job `assessment` là `null`).
- `result: IngestionResultView | AssessmentResultView | null`, chọn theo `type` (`job_view` của `ai/app/schemas.py`). Job `ingestion` trả đúng như K3, cộng khoá `submissionId: null`.
- Fixture F2, F3 của M1 không có khoá `submissionId`: `ai/tests/contract/test_contracts.py::test_examples_validate` được sửa để chấp nhận đúng một khoá thiếu đó với giá trị `null` (m4b Task 5), không nới gì khác.
- NestJS: `JobView` của `backend/src/modules/ai/ai-contract.ts` giữ nguyên; thêm `AssessmentJobView` (cùng field, `submissionId: string | null`, `result: AssessmentResult | null`) dùng cho job `assessment`.

## C5. Job `assessment`: idempotent, stage, lỗi

- Khoá `idempotency_key("assessment", submissionId)` = `assessment:<submissionId>`; trùng khoá: job `failed` (mã khác `canceled`) đưa về `queued`, `attempts = 0`, `error = null`; còn lại trả job cũ (cùng luật K2).
- `stage`: `queued` → `rules` (đọc GridFS, giải nén, S1) → `compile` → `tests` → `done`. M5 chèn bước của nó trước `done`.
- `error.code`: `storage_not_found`, `invalid_starter`, `invalid_test_group` (không thử lại, `message` = `<tên nhóm>: <chi tiết>` với `invalid_test_group`); `sandbox_unavailable`, `internal_error` (thử lại theo `JobQueue.fail(retryable=True)`; riêng payload không validate được thì `internal_error` không thử lại); `attempts_exhausted`. Lỗi trong bài của sinh viên là kết quả, không phải lỗi job.

## C6. Định dạng zip (spec mục 11.1, 8)

- Chung: không mã hoá, không zip64, phương thức nén 0 hoặc 8, không symlink, không đường tuyệt đối, không `..`, không `\`; mỗi đoạn tên khớp `^[A-Za-z0-9._ -]{1,100}$`; bỏ qua `__MACOSX/` và mọi `.DS_Store`; ≤ 2.000 mục; tổng byte giải nén ≤ 20.971.520 (`runner` đếm byte thật khi giải nén; NestJS kiểm số khai báo); zip tải lên ≤ `TEST_ZIP_MAX_BYTES` (mặc định 10.485.760).
- **Trần cho cả lượt:** cộng mọi nhóm test của một bài: ≤ 200 case và ≤ 104.857.600 byte giải nén; vượt → `invalid_test_group` (NestJS lúc khai báo, `runner` kiểm lại). Một lượt chạy tối đa `SANDBOX_JOB_TIMEOUT_S` (mặc định 600 s, tính từ lúc vào `run_self_check`, xét trước mỗi container sau lần biên dịch đầu): hết giờ thì nhóm chưa dựng xong → `skipped`/`job_time_limit`, case còn lại → `not_run`; job vẫn `succeeded`. Lượt thường đã `time_limit`, `memory_limit` hay `output_limit` thì không chạy lượt sanitizer của case đó (tính là `run_incomplete`).
- **File khung `initial.zip`:** ≤ 200 file; mọi mục cùng nằm trong một thư mục gốc thì bỏ thư mục đó. Thư mục build = mọi file khung, rồi chồng **chỉ** các file có tên trong `submitFiles` từ bài nộp, rồi chồng `src/*` của nhóm `driver`.
- **Nhóm `io`:** chỉ `cases/<case>/…`, `<case>` khớp `^[A-Za-z0-9._-]{1,64}$`, 1–200 case. Trong case: `expected` (bắt buộc, ≤ 1.048.576 byte); `args` (tuỳ chọn, một dòng ≤ 1.024 byte, tách bằng `shlex.split`, ≤ 16 đối số); `exit_code` (tuỳ chọn, số nguyên 0–119, mặc định 0; từ 120 trở lên trùng mã của wrapper, `timeout`, shell và signal); `input` (tuỳ chọn, làm stdin); file khác có tên bắt đầu bằng `input` (ví dụ `input.txt`) đặt vào thư mục làm việc của case. Tên khác → `invalid_test_group`. Không có `input` thì stdin là `/dev/null`.
- **Nhóm `driver`:** thêm `src/<file>` (phẳng, ≥ 1 file); case như `io` nhưng không có `args`: driver nhận đúng một đối số là tên case. Biên dịch bằng `compileCommand` của nhóm trong thư mục build riêng.
- Thư mục làm việc khi chạy là thư mục của case; `expected` và `exit_code` **không bao giờ** vào sandbox (so ở `runner`).
- **Một cách đọc cho `args` và `exit_code` (sửa sau review M4c-F3, 2026-12-23; NestJS và `runner` phải nhận và từ chối cùng một tập file):** cả file `args` ≤ 1.024 byte tính cả ký tự xuống dòng cuối (tuỳ chọn đúng một LF hoặc CR LF; CR lẻ là sai), không chứa byte NUL, không chứa dấu gạch chéo ngược (U+005C), là UTF-8 hợp lệ; `exit_code` chỉ gồm 1–3 chữ số ASCII, sau đó tuỳ chọn một `\n` hoặc `\r\n`, không BOM, không khoảng trắng đầu, giá trị 0–119.

## C7. Lệnh biên dịch

Hai bản cài đặt cùng qua bảng dưới: Python `ai/cpp/compile_command.py` (m4a Task 2), TS `backend/src/modules/check-config/compile-command.ts` (m4c Task 1).

Tách bằng `shlex.split` (Python) / bộ tách chỉ hỗ trợ khoảng trắng, nháy đơn, nháy kép (TS); cả lệnh ≤ 2.000 ký tự; ≤ 64 token; token đầu đúng `g++`; mọi token khớp `^[A-Za-z0-9_./=+,:-]+$`, không bắt đầu bằng `/`, không chứa `..`; đúng một token `-o`, theo sau là tên `^[A-Za-z0-9._-]{1,64}$` không bắt đầu bằng `-` và khác `.` (tên file chạy); không có token nào khác bắt đầu bằng `-o` hay `--output`; không có `-fplugin`, `-iplugindir`, `-wrapper`, `-B`, `-specs`, `--specs`, `@file` (so tiền tố). Không bao giờ chạy qua shell. Lệnh sanitizer = token gốc + `-fsanitize=address,undefined -fno-omit-frame-pointer -g`.

| Lệnh | Kết quả |
|---|---|
| `g++ -std=c++17 -Wall -Wextra -O2 -o charging main.cpp charging.cpp` | hợp lệ, file chạy `charging` |
| `g++ -o driver driver.cpp charging.cpp` | hợp lệ, `driver` |
| `clang++ -o a a.cpp` | sai: không phải `g++` |
| `g++ a.cpp` | sai: thiếu `-o` |
| `g++ -o a -o b a.cpp` | sai: hai `-o` |
| `g++ -o ../a a.cpp` | sai: `..` |
| `g++ -o a a.cpp; rm -rf /` | sai: ký tự `;` |
| `g++ -o a $(cat x).cpp` | sai: ký tự `$` |
| `g++ -o a /etc/passwd` | sai: đường tuyệt đối |
| `g++ -fplugin=x.so -o a a.cpp` | sai: cờ cấm |
| `g++ @opts -o a a.cpp` | sai: cờ cấm |
| `g++ --specs=x -o a a.cpp` | sai: cờ cấm |
| `g++ -iplugindir=x -o a a.cpp` | sai: cờ cấm |
| `g++ -oa a.cpp` | sai: `-o` dính liền |
| `g++ --output=b -o a a.cpp` | sai: `--output` |
| `g++ -o -c a.cpp` | sai: tên file chạy bắt đầu bằng `-` |
| `g++ -o . a.cpp` | sai: tên file chạy là `.` |
| `g++ --prefix=./tools/ -o a a.cpp` | sai: tuỳ chọn ngoài danh sách cho phép |
| `g++ -Wl,-plugin,./x.so -o a a.cpp` | sai: tuỳ chọn ngoài danh sách cho phép |
| `g++ -Xlinker -plugin -o a a.cpp` | sai: tuỳ chọn ngoài danh sách cho phép |
| `g++ -I/etc -o a a.cpp` | sai: tuỳ chọn ngoài danh sách cho phép |
| `g++ -include/etc/passwd -o a a.cpp` | sai: tuỳ chọn ngoài danh sách cho phép |
| `g++ -MD -MF/tmp/x -o a a.cpp` | sai: tuỳ chọn ngoài danh sách cho phép |
| `g++ -fdump-tree-all=/tmp/x -o a a.cpp` | sai: tuỳ chọn ngoài danh sách cho phép |
| `g++ -c -o a a.cpp` | sai: tuỳ chọn ngoài danh sách cho phép |
| `g++ -Iinclude -DNDEBUG -DMAX_SLOTS=10 -pedantic -pthread -g -fno-elide-constructors -o a a.cpp -lm` | hợp lệ, `a` |
| `g++ -std=gnu++20 -O0 -Wno-unused-parameter -Werror=return-type -o a a.cpp` | hợp lệ, `a` |

**Danh sách cho phép với token bắt đầu bằng `-` (sửa sau review M4c-F2, 2026-12-23; thay cho danh sách cấm ở đoạn trên, danh sách cấm cũ vẫn là các dòng test).** Ngoài cặp `-o <tên>`, một token bắt đầu bằng `-` chỉ hợp lệ khi khớp trọn một trong các mẫu sau; mọi token `-…` khác đều sai:

| Mẫu (khớp trọn token) | Ví dụ |
|---|---|
| `^-std=(c|gnu)\+\+[0-9a-z]{2}$` | `-std=c++17`, `-std=gnu++20` |
| `^-O[0-3sg]?$` | `-O2`, `-O0`, `-Og` |
| `^-g[0-3]?$` | `-g` |
| `^-w$` hoặc `^-W[A-Za-z][A-Za-z0-9=+-]*$` (không có dấu phẩy, nên `-Wl,…`, `-Wa,…`, `-Wp,…` sai) | `-Wall`, `-Werror=return-type` |
| `^-pedantic(-errors)?$` | `-pedantic` |
| `^-pthread$` | `-pthread` |
| `^-D[A-Za-z_][A-Za-z0-9_]*(=[A-Za-z0-9_.+-]*)?$` | `-DNDEBUG`, `-DMAX_SLOTS=10` |
| `^-I[A-Za-z0-9_.][A-Za-z0-9_./-]*$` (dính liền; luật chung vẫn cấm `..` và đường tuyệt đối) | `-Iinclude`, `-I.` |
| `^-l[A-Za-z0-9_+-]+$` | `-lm` |
| đúng một trong `-fno-elide-constructors`, `-fno-exceptions`, `-fno-rtti`, `-fpermissive` | |

Token không bắt đầu bằng `-` giữ luật cũ. Lệnh chứa dấu gạch chéo ngược (U+005C) ở bất kỳ đâu là sai ở cả hai bản cài đặt (sửa sau review M4a-F6: `shlex` nhận escape còn bộ tách TS thì không). Hai bản cài đặt (Python, TS) cùng dùng đúng các mẫu trên và cùng qua toàn bộ bảng.

## C8. Quy định S1 (spec mục 11.2, 21)

- `IncludeSpec`: `^<[A-Za-z0-9_./+-]{1,100}>$` hoặc `^"[A-Za-z0-9_./+-]{1,100}"$`, ghi kèm dấu. Danh sách rỗng = không kiểm include. So khớp nguyên văn đường include của `#include` trong file nộp (ngoài comment, chuỗi).
- `BannedPattern`: `rule:no_main` (định nghĩa hàm tên đúng `main` ở phạm vi ngoài cùng hoặc trong namespace), `rule:no_output` (định danh `cout`, `cerr`, `clog`, `wcout`, `wcerr`, `printf`, `puts`, `putchar`, `fprintf`, `fputs`, `perror`, `vprintf`), hoặc một định danh C++ `^[A-Za-z_][A-Za-z0-9_]{0,63}$` bị cấm xuất hiện ngoài comment, chuỗi.
- **Sửa sau review M4a (2026-12-23):** (a) include bị cấm được nhận ra ở mọi dạng mà GCC coi là nạp file: `#include`, `#include_next`, `#import`, digraph `%:include`, chỉ thị bị ngắt bằng dấu gạch chéo ngược + xuống dòng, và sau comment có `*/` bị ngắt dòng kiểu đó — tức là xét sau khi nối dòng như bộ tiền xử lý; (b) định danh bị cấm (kể cả `rule:no_output`) cũng được tìm trong thân `#define` và sau khi nối dòng; (c) một `BannedPattern` dạng định danh khớp cả **từ khoá** C++ (`goto`, `new`, `delete`…) lẫn tên kiểu/macro (`size_t`, `NULL`): mọi token nguyên vẹn ngoài comment và chuỗi; (d) mỗi file được phân tích tối đa 1.000 ms; quá hạn → `analysis_timeout`, xử lý như `missing_file` (S2–S3 bị bỏ, `rules_blocked`); S1 tôn trọng hạn của cả lượt.
- **Giới hạn đã biết (re-review M4a-R1-N2, 2026-12-23):** S1 đọc file theo C++17 nên bỏ sót các cách viết chỉ có nghĩa khi `compileCommand` dùng chuẩn cũ hơn mà C7 vẫn cho phép: trigraph dưới `-std=c++98`/`c++11`/`c++14` chặt (ví dụ `??=include`), và hai dạng literal mà chuẩn cũ đọc khác (`1'c'` ở C++11, `R"("` ở C++98) có thể che một lời gọi in hoặc một `#include` phía sau. Ngoài phạm vi (a)–(d): `__has_include`, chỉ thị nằm trong raw string, và nối token (`co##ut`). `#include` qua macro được báo là `banned_include` theo tên macro, kể cả khi macro trỏ tới thư viện được phép (sửa 2026-12-24 sau review cuối: trước đây ghi là ngoài phạm vi, không đúng với code). S1 là kiểm tra quy định, không phải ranh giới an toàn — sandbox S2–S3 mới là ranh giới đó.
- Chỉ kiểm file trong `submitFiles`. Cờ lỗi cú pháp của cây không làm bài bị từ chối. `missing_file`/`file_too_large`/`analysis_timeout` làm S2–S3 bị bỏ (`rules_blocked`); vi phạm khác vẫn chạy S2–S3.

## C9. Route NestJS mới (không route M1 nào đổi)

"Thấy bài" = `AssignmentAccess.findVisible` (404 khi không thấy); "quản lý bài" = `AssignmentManageGuard` (`@Roles(Role.LECTURE, Role.ADMIN)`, 403 khi không phải giảng viên của bài) — cả hai ở `backend/src/modules/assignment/assignment-access.ts`. Tự kiểm tra không dùng LLM nên không qua `LlmConsentGuard` (spec mục 11.3).

| Route | Ai | Body | Trả | Lỗi |
|---|---|---|---|---|
| `GET /assignments/:id/check-config` | thấy bài | — | `CheckConfigView` | 404 |
| `PUT /assignments/:id/check-config` | quản lý bài | `{compileCommand: string\|null, submitFiles: string[], rules: {allowedIncludes: string[], bannedPatterns: string[]}}` (thay cả khối) | 200 `CheckConfigView` | 400 `invalid_compile_command`, `invalid_submit_files`, `invalid_rules` |
| `PUT /assignments/:id/starter` | quản lý bài | multipart `file` | 200 `StarterView` | 400 `invalid_zip`; 413 |
| `DELETE /assignments/:id/starter` | quản lý bài | — | 204 (file GridFS giữ lại, D21) | |
| `GET /assignments/:id/test-groups` | thấy bài | — | `TestGroupView[]` theo `createdAt`; người không quản lý bài chỉ thấy `public` | 404 |
| `POST /assignments/:id/test-groups` | quản lý bài | multipart `file`, `name`, `kind`, `compare`, `compileCommand?`, `visibility?` | 201 `TestGroupView` | 400 `invalid_zip`, `invalid_test_group`, `invalid_compile_command`, `visibility_not_supported`; 413 |
| `PATCH /assignments/:id/test-groups/:groupId` | quản lý bài | `{name?, compare?, compileCommand?: string\|null}` | 200 `TestGroupView` | 400 như trên, gồm `invalid_test_group` khi `compileCommand` là `null` hay rỗng ở nhóm `driver`; 404 |
| `PUT /assignments/:id/test-groups/:groupId/file` | quản lý bài | multipart `file` | 200 `TestGroupView` | như `POST`; 404 |
| `DELETE /assignments/:id/test-groups/:groupId` | quản lý bài | — | 204 (file GridFS giữ lại) | 404 |
| `POST /assignments/:id/submissions` | thấy bài | multipart `files` (1–10 file), field `mode` | 201 `SubmissionView`; 200 `SubmissionView` với `reused: true` (D3) | 400 `invalid_mode`, `missing_files`, `unexpected_file`, `duplicate_file`, `empty_file`; 409 `self_check_not_configured`; 413; 429 `self_check_quota_exceeded` (C11) |
| `GET /submissions/:id` | người nộp; người quản lý bài | — | `SubmissionView` (kéo job trước khi trả, không cron — spec mục 7.1) | 404 |
| `GET /assignments/:id/submissions?mode=self_check[&mine=true]` | thấy bài: bài của mình; quản lý bài: mọi bài; có `mine=true` thì mọi vai trò chỉ nhận bài `uploadedBy` = người gọi, lọc **trước** giới hạn 50 (sửa sau review M4e, 2026-12-23) | — | `SubmissionListItem[]` mới nhất trước, ≤ 50 | 400 `invalid_mode` (thiếu `mode` hoặc khác `self_check`); `mine` khác `true`/vắng → 400 theo DTO |
| `GET /self-check/quota` | đã đăng nhập | — | `QuotaStatus` | |
| `GET /admin/jobs/stats` | `admin` | — | `JobStatsView` (C1, chuyển nguyên) | 503 `ai_unavailable` |

Kiểu:
- `CheckConfigView = {assignmentId, compileCommand: string|null, submitFiles: string[], rules: {allowedIncludes, bannedPatterns}, starter: StarterView|null, ready: boolean}`; `ready = compileCommand !== null && submitFiles.length > 0`.
- `StarterView = {documentId, filename, size, version, createdAt}` (đọc từ `DocumentFile` `kind = "starter"`, không thêm field vào `DocumentFile`).
- `TestGroupView = {id, assignmentId, name, visibility, kind, compare, compileCommand: string|null, effectiveCompileCommand: string|null, filename, size, caseNames: string[], createdAt, updatedAt}`.
- `SubmissionView = {id, assignmentId, mode, source: "student"|"bulk", status: "queued"|"running"|"done"|"failed", stage: string|null, files: [{name, size, sha256}], checkResult: AssessmentResultView|null, error: {code, message}|null, reused: boolean, createdAt, updatedAt}`.
- `SubmissionListItem = {id, mode, source, status, stage, files: [{name}], summary: ResultSummary|null, errorCode: string|null, createdAt}`.
- `QuotaStatus = {used: number, limit: number|null, remaining: number|null, resetAt: string}`; `limit = remaining = null` với `lecture`, `admin` (D19).

## C10. Mã lỗi NestJS mới (thêm vào `ERROR_CODES`, frontend đọc `code`)

400: `invalid_compile_command`, `invalid_submit_files`, `invalid_rules`, `invalid_zip`, `invalid_test_group`, `visibility_not_supported`, `invalid_mode`, `missing_files`, `unexpected_file`, `duplicate_file`, `empty_file`. 409: `self_check_not_configured`, `starter_upload_conflict` (thêm sau review M4c-R1-N2, 2026-12-23: một lượt tải bộ khởi đầu khác mới hơn đã được áp dụng; lượt này không được áp dụng, bản ghi và file của nó bị xoá; m4d thêm mã, frontend thêm câu báo và nạp lại cấu hình). Hai nhóm này do m4c thêm (trước khi merge M2). 429 `self_check_quota_exceeded` do m4d thêm sau merge M2, qua `apiError(code, message, {limit, resetAt})` của M2e (C11). Dùng lại `ai_unavailable` (503) của M1.

## C11. Quota tự kiểm tra (spec mục 11.3)

- `SelfCheckQuotaService` ở `backend/src/modules/submission/self-check-quota.service.ts`, collection `selfcheckquotas {userId, day, count, createdAt}`, unique `(userId, day)`, TTL `createdAt` 259.200 s. Cùng cách đếm hai bước nguyên tử và cùng "ngày" UTC+7 như M2e ([M2e](2026-12-11-m2e-backend-quota.md) M2e-2, M2e-3; file có trên nhánh sau khi merge M2); import `quotaDay(now) → {day, resetAt: Date}` từ `backend/src/common/quota-day.ts` của M2e, không tạo lại.
- Hết lượt: 429 `{statusCode: 429, code: "self_check_quota_exceeded", message, limit, resetAt}`, `resetAt` dạng ISO. `limit` = `SELF_CHECK_DAILY_QUOTA` (mặc định 10, D23). `lecture`, `admin` không bị đếm.
- Không tốn lượt: bài trả lại do trùng nội dung (`reused`, D3); hoàn lượt khi thua cuộc đua khoá trùng, khi lưu bài hỏng, hoặc khi `ai-api` từ chối payload, lúc nộp (m4d Task 4) hay lúc gửi lại khi đọc (m4d Task 5; hoàn vào ngày của `createdAt`, đúng một lần). Job hỏng sau khi đã nhận (kể cả lỗi hệ thống) không hoàn lượt ở M4.
