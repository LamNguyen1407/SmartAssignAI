# M4a Lõi runner: S1–S3 chạy được với sandbox giả — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Hàm `run_self_check` thuần Python chạy đủ S1 (quy định), S2 (biên dịch + biên dịch sanitizer), S3 (chạy case, so output, bằng chứng bộ nhớ) và trả `AssessmentResultView`; mọi test pass bằng `FakeSandbox`, không cần Docker hay MongoDB.

**Architecture:** Gói `ai/cpp/` (phân tích C++ bằng tree-sitter, kiểm lệnh biên dịch) dùng chung cho `ai-api` và `runner`. Gói `ai/runner/` gồm hàm thuần (`rules`, `archive`, `compare`, `sanitizer`), model hợp đồng Pydantic (`models`), interface đồng bộ `Sandbox`/`Workspace` cùng bản giả (`sandbox`), và `pipeline.run_self_check`. Pipeline không biết MongoDB hay asyncio: tiến độ báo qua callback `progress(stage)`; callback ném `LeaseLost` thì pipeline dừng. Bản Docker và tiến trình `runner` ở [m4b](2026-12-11-m4b-runner-service.md).

**Tech Stack:** Python 3.12, Pydantic 2.14 (qua FastAPI của M1), tree-sitter 0.27.0, tree-sitter-cpp 0.23.4, thư viện chuẩn `zipfile`, `shlex`, `hashlib`; pytest, ruff.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) mục 5.2 (luật ranh giới), 11.1 (nhóm test, zip, so output), 11.2 (S1–S3), 12.3 (sandbox), 21. Hợp đồng: [2026-12-11-m4-contracts.md](2026-12-11-m4-contracts.md) C2, C3, C6, C7, C8; fixture [2026-12-11-m4-fixtures.md](2026-12-11-m4-fixtures.md) F-M4-1, F-M4-2; quyết định D5–D10, D24, D28 của [chỉ mục M4](2026-12-11-m4-index.md).

## Global Constraints

- **Lane `ai`**, plan đầu của lane, chạy song song với lane `backend` (m4c) và `frontend` (m4e → m4f). Chỉ tạo, sửa file dưới `ai/`. Hợp đồng với lane khác chỉ là C1–C11, F-M4-1…8; không đọc code của `backend/`, `frontend/`. Cần sửa ngoài `ai/` thì ghi "Needs integration: <file> <thay đổi>" vào báo cáo.
- **Commit** đúng một lệnh ghi ở bước Commit của từng task: `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`. Không `git add -A`/`.`, không `git stash`/`reset`/`checkout -- <path>`, không push, không đổi nhánh, không merge. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá lock.
- **Review** theo pathspec: `git log --oneline BASE..HEAD -- ai/`, `git diff -U10 BASE..HEAD -- ai/`; tự soát bằng `git status --porcelain -- ai/`.
- **Docker qua Colima** (luật chung M4): plan này không chạy container nào. MongoDB cho test đã chạy sẵn (`docker compose -f deploy/compose.dev.yml ps mongo` báo `healthy`); không `up`/`stop`/`restart`/`down`.
- **Test:** không tạo `__init__.py` trong `ai/tests/**` (M1 không có file nào; với import mode mặc định `prepend`, `ai/tests/runner/__init__.py` sẽ che gói thật `ai/runner`). Module trợ giúp `zips.py`, `pipeline_fixtures.py` chỉ import từ test cùng thư mục `ai/tests/runner/`. Gói thật `ai/cpp/__init__.py`, `ai/runner/__init__.py` để rỗng (không import docker hay tree-sitter khi import gói).
- Code của sinh viên không bao giờ chạy trong tiến trình Python (spec mục 5.2): S1 chỉ phân tích cú pháp; mọi lần biên dịch, chạy đi qua `Sandbox`. Plan này không có boundary LLM (spec mục 11.3).
- Dependency mới, ghim: `docker~=7.2.0` (https://pypi.org/pypi/docker/json, `tree-sitter~=0.27.0` (https://pypi.org/pypi/tree-sitter/json), `tree-sitter-cpp~=0.23.4` (https://pypi.org/pypi/tree-sitter-cpp/json); cả ba là bản mới nhất ngày 2026-12-23 (`ai/.venv/bin/python -m pip index versions <gói>`), có wheel cho Python 3.12 (CI, image) và 3.14 (`ai/.venv` của máy). Không thêm gì khác. Cài gói đã được duyệt.
- Không tên, MSSV, bài thật của sinh viên; nguồn C++ trong test tự viết. Văn bản tiếng Việt, định danh tiếng Anh.
- Verify: `cd ai && .venv/bin/ruff check . && .venv/bin/ruff format --check . && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 .venv/bin/pytest`.

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| A1 | S1 phân tích bytes bằng tree-sitter trong tiến trình `runner`, sau khi đã kiểm cỡ file | Spec mục 11.2 S1 "không chạy code"; tree-sitter chịu được code không biên dịch nổi, comment và chuỗi là node riêng (bản đồ công nghệ M4 mục 4, đã chạy với 0.27.0/0.23.4) |
| A2 | Bố cục workspace: `b<k>/` thư mục build thứ k, `b<k>s/` bản sanitizer, `g<i>/<case>/` thư mục làm việc của case; nạp một lần cho cả job | D10; nạp một lần rẻ hơn nạp lại cho mỗi container |
| A3 | Build `k` xác định bởi (`argv` của lệnh, tập file chồng thêm của nhóm `driver`); nhóm `io` có lệnh trùng lệnh của bài dùng lại `b0` | Spec mục 11.1 "biên dịch một lần" |
| A4 | `run_self_check` đồng bộ; m4b chạy nó trong `asyncio.to_thread` và nối `progress` với `JobQueue.heartbeat` | docker-py là API chặn; hàm đồng bộ test được không cần event loop |
| A5 | Lượt sanitizer chạy sau lượt thường của từng case, cùng input, chỉ lấy `memory`; bỏ qua khi lượt thường đã vượt giới hạn; lượt không kiểm xong không bao giờ tính là "sạch" (C3) | D8; spec mục 11.2 S3; báo "sạch" khi chưa kiểm được là sai với sinh viên |
| A7 | Trần thời gian cả lượt nằm trong pipeline (`CheckConfig.job_timeout_s`, đồng hồ inject) | C6; test được bằng đồng hồ giả |
| A6 | `ASAN_OPTIONS=detect_leaks=1:abort_on_error=0:allocator_may_return_null=1`, `LSAN_OPTIONS=exitcode=23`, `UBSAN_OPTIONS=print_stacktrace=1:halt_on_error=0` | https://github.com/google/sanitizers/wiki/AddressSanitizerLeakSanitizer (đọc 2026-12-11); bật tường minh vì Colima trên Mac M chạy VM arm64; chạy đúng hay không do spike m4b Task 1 (S0-1) xác nhận (chưa kiểm chứng) |

## Review Focus

1. `#include <map>`, `main`, `cout` nằm trong comment, chuỗi, raw string; hoặc `void A::main()` là hàm thành viên → S1 không báo sai; `int main()` thật (cả trong namespace) bị báo → test ở Task 1, Task 4.
2. Zip ghi sai kích thước trong header, hoặc 2.001 mục nhỏ, hoặc có symlink → bị từ chối trước khi tốn bộ nhớ → test ở Task 5.
3. Output dùng `\r\n` hoặc thiếu xuống dòng cuối: `trim` đạt, `exact` không; khác biệt báo đúng số dòng → test ở Task 6.
4. Không file `expected`/`exit_code` nào được nạp vào sandbox → test ở Task 8.
5. Bài nộp có thêm file trùng tên file khung nhưng không thuộc `submitFiles` (ví dụ `main.cpp`) → không bao giờ đè file khung → test ở Task 7.

## Cấu trúc file

| Path | Trách nhiệm | Task |
|---|---|---|
| `ai/contracts/v1/examples/` (4 file) | Bản chính fixture F-M4-1, 2, 3, 8 | 1 |
| `ai/pyproject.toml` | Dependency, gói `cpp*`, `runner*`, marker `sandbox` | 1 |
| `ai/cpp/parse.py` | `parse_cpp`, `CppSource`, `Include`, `Symbol` | 1 |
| `ai/cpp/compile_command.py` | `parse_compile_command`, `CompileCommand` | 2 |
| `ai/runner/models.py` | Model hợp đồng C2, C3 | 3 |
| `ai/runner/rules.py` | S1 | 4 |
| `ai/runner/archive.py` | Giải nén an toàn, bố cục file khung và nhóm test | 5 |
| `ai/runner/compare.py`, `ai/runner/sanitizer.py` | So output, đọc báo cáo sanitizer | 6 |
| `ai/runner/sandbox.py` | `Sandbox`, `Workspace`, `SandboxRun`, `SandboxResult`, `FakeSandbox` | 7 |
| `ai/runner/pipeline.py` | `run_self_check` | 7, 8 |
| `ai/tests/cpp/`, `ai/tests/runner/` (không `__init__.py`) | Test | 1–8 |

---

### Task 1: Fixture hợp đồng, dependency, marker và `ai/cpp/parse.py`

**Files:**
- Create (bản chính fixture, commit riêng trước): `ai/contracts/v1/examples/assessment-request.json`, `job-assessment-succeeded.json`, `job-assessment-failed.json`, `job-stats.json`
- Modify: `ai/pyproject.toml` (ba dependency ở Global Constraints; `[tool.setuptools.packages.find] include` thêm `"cpp*"`, `"runner*"`; `markers` thêm `"sandbox: cần Docker thật; chỉ chạy khi RUN_SANDBOX_TESTS=1"`)
- Create: `ai/cpp/__init__.py` (rỗng), `ai/cpp/parse.py`, `ai/tests/cpp/test_parse.py`

**Interfaces:**
- Produces (Task 4; M2 dùng lại):
  - `@dataclass(frozen=True) class Include: path: str; line: int; system: bool` — `path` giữ dấu (`"<vector>"`, `'"charging.h"'`), `line` đếm từ 1, `system` khi node là `system_lib_string`
  - `@dataclass(frozen=True) class Symbol: name: str; line: int`
  - `class CppSource`: `has_error: bool`; `includes() -> list[Include]`; `function_definitions() -> list[Symbol]` (tên đúng như declarator: `main`, `A::main`); `identifiers(names: Collection[str]) -> list[Symbol]` (node `identifier`, `field_identifier`, `type_identifier`, `namespace_identifier` có text thuộc `names`)
  - `def parse_cpp(data: bytes) -> CppSource` — `Language(tree_sitter_cpp.language())`, `Parser(lang)`, `Query(lang, …)`, `QueryCursor(query).captures(node)` trả dict (README https://github.com/tree-sitter/py-tree-sitter; đã chạy thử trong bản đồ công nghệ M4 mục 4)

- [ ] **Step 1: Tạo 4 fixture và commit ngay** (lane khác cần sớm) — từ gốc worktree chạy script ở mục "Tạo file" của [2026-12-11-m4-fixtures.md](2026-12-11-m4-fixtures.md) với đối số `ai`; Expected: in 4 dòng `wrote ai/contracts/v1/examples/…`. Không sửa tay nội dung. Commit: `git add -- ai/contracts/v1/examples/assessment-request.json ai/contracts/v1/examples/job-assessment-succeeded.json ai/contracts/v1/examples/job-assessment-failed.json ai/contracts/v1/examples/job-stats.json && git commit -m "test(ai): add the M4 contract fixtures" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/contracts/v1/examples/assessment-request.json ai/contracts/v1/examples/job-assessment-succeeded.json ai/contracts/v1/examples/job-assessment-failed.json ai/contracts/v1/examples/job-stats.json`
  - `tests/contract/test_cross_lane_fixtures.py` có thể đỏ cho tới khi cả ba lane đã tạo bản sao của mình (cửa sổ ở D28 của chỉ mục): đỏ chỉ vì file `submission-view-done.json`, `check-config-view.json`, `test-groups.json`, `submission-list.json`, `job-stats.json` ở `backend/` hay `frontend/` thì ghi vào báo cáo, không sửa
- [ ] **Step 1b: Cài dependency** — sửa `pyproject.toml`; `cd ai && .venv/bin/python -m pip install -e ".[dev]"`; `.venv/bin/python -c "import docker, tree_sitter, tree_sitter_cpp"` exit 0
- [ ] **Step 2: Viết `ai/tests/cpp/test_parse.py`**
  - `test_includes_keep_delimiters_and_kind` — `b'#include <vector>\n#include "charging.h"\n'` → `[Include("<vector>", 1, True), Include('"charging.h"', 2, False)]`
  - `test_include_in_comment_or_string_ignored` — `// #include <map>`, `/* #include <map> */`, `const char* s = "#include <map>";`, `auto r = R"(#include <map>)";` → `includes() == []`
  - `test_function_definitions` — `int main(){}` → `["main"]`; `namespace n { int main(){ return 0; } }` → `["main"]`; `void A::main(){}` → `["A::main"]`; `int main();` → `[]`
  - `test_identifiers_skip_comments_and_strings` — dòng 1 `std::cout << 1; // printf`, dòng 2 `const char* t = "cerr";` → `identifiers({"cout","printf","cerr"}) == [Symbol("cout", 1)]`
  - `test_syntax_error_still_parsed` — `b"#include <map>\nint f( {"` → `has_error is True`, `includes()` có `<map>`
  - `test_macro_hidden_main_is_a_known_limit` — `#define M main\nint M(){ return 0; }` → `"main"` không nằm trong tên (giới hạn đã biết: S2 bắt bằng lỗi liên kết trùng `main`; runbook M4 ghi lại)
- [ ] **Step 3: Chạy `cd ai && .venv/bin/pytest tests/cpp -q`** — Expected: FAIL (`ModuleNotFoundError: cpp.parse`)
- [ ] **Step 4: Viết `ai/cpp/parse.py`**
- [ ] **Step 5: Chạy lại** — Expected: PASS; `.venv/bin/ruff check . && .venv/bin/ruff format --check .` sạch
- [ ] **Step 6: Commit** — `git add -- ai/pyproject.toml ai/cpp/__init__.py ai/cpp/parse.py ai/tests/cpp/test_parse.py && git commit -m "feat(ai): add the shared C++ parser on tree-sitter" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/pyproject.toml ai/cpp/__init__.py ai/cpp/parse.py ai/tests/cpp/test_parse.py`

### Task 2: Kiểm lệnh biên dịch `ai/cpp/compile_command.py`

**Files:**
- Create: `ai/cpp/compile_command.py`, `ai/tests/cpp/test_compile_command.py`

**Interfaces:**
- Produces (Task 3, 7):
  - `class CompileCommandError(ValueError)` — message tiếng Việt nêu lý do
  - `SANITIZER_FLAGS = ("-fsanitize=address,undefined", "-fno-omit-frame-pointer", "-g")`
  - `@dataclass(frozen=True) class CompileCommand: argv: tuple[str, ...]; output: str`; `def sanitized(self) -> tuple[str, ...]` = `argv + SANITIZER_FLAGS`
  - `def parse_compile_command(text: str) -> CompileCommand` — luật C7, đúng thứ tự: ≤ 2.000 ký tự, `shlex.split` (lỗi → `CompileCommandError`), ≤ 64 token, token đầu `g++`, regex token, đường tuyệt đối, `..`, cờ cấm (tiền tố `-fplugin`, `-iplugindir`, `-wrapper`, `-B`, `-specs`, `--specs`, `@`), đúng một token `-o` + tên hợp lệ (không bắt đầu bằng `-`, khác `.`), không token nào khác có tiền tố `-o` hay `--output`

- [ ] **Step 1: Viết test** — `@pytest.mark.parametrize` đúng 17 dòng bảng C7 (chép nguyên văn lệnh; hợp lệ → `output` đúng; sai → `CompileCommandError`); thêm: nháy không đóng `g++ -o a 'a.cpp` → lỗi; 65 token → lỗi; 2.001 ký tự → lỗi; `parse_compile_command(<dòng 1>).sanitized()[-3:] == SANITIZER_FLAGS`
- [ ] **Step 2: Chạy `.venv/bin/pytest tests/cpp/test_compile_command.py -q`** — Expected: FAIL (ImportError)
- [ ] **Step 3: Viết `compile_command.py`**
- [ ] **Step 4: Chạy lại** — Expected: PASS
- [ ] **Step 5: Commit** — `git add -- ai/cpp/compile_command.py ai/tests/cpp/test_compile_command.py && git commit -m "feat(ai): validate compile commands as argv without a shell" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/cpp/compile_command.py ai/tests/cpp/test_compile_command.py`

### Task 3: Model hợp đồng C2, C3

**Files:**
- Create: `ai/runner/__init__.py` (rỗng), `ai/runner/models.py`, `ai/tests/runner/test_models.py`
- Đọc (không sửa): `ai/contracts/v1/examples/assessment-request.json`, `job-assessment-succeeded.json` (F-M4-1, F-M4-2, Task 1)

**Interfaces:**
- Consumes: `parse_compile_command` (Task 2)
- Produces (Task 4–8; m4b Task 4–6; m4h; M5):
  - `_Camel(BaseModel)`: `ConfigDict(alias_generator=to_camel, populate_by_name=True)`; `_CamelRequest(_Camel)` thêm `extra="forbid"` (cùng cách `ai/app/schemas.py` `_Model`/`_Request`; `ai/runner/` không import `app` để `runner` không kéo FastAPI vào lõi)
  - Kiểu: `ObjectIdStr` `^[0-9a-f]{24}$`, `FileName` `^[A-Za-z0-9._-]{1,64}$`, `Sha256Hex` `^[0-9a-f]{64}$`, `IncludeSpec`, `BannedPattern` (regex C8)
  - Request (C2): `SubmittedFile`, `StarterRef`, `CheckRules`, `TestGroupSnapshot`, `AssessmentRequest` với field snake_case `submission_id, assignment_id, mode, student_ref, files, starter, compile_command, submit_files, rules, test_groups`; validator: `compile_command` của request và mỗi nhóm qua `parse_compile_command`; `files[].name` không trùng, ∈ `submit_files`; đuôi `submit_files` theo C2
  - Kết quả (C3): `RuleViolation`, `RulesResult`, `BuildResult`, `CompileResult(BuildResult)` (thêm `sanitizer: BuildResult`), `CaseDiff`, `CaseResult`, `GroupResult`, `MemoryFinding`, `MemoryResult`, `TestsResult`, `ResultSummary`, `CheckEnvironment`, `AssessmentResultView` (`schema_version: Literal[1] = 1`)
  - Hằng `VIOLATION_CODES`, `BUILD_STATUSES`, `VERDICTS` (thứ tự ưu tiên C3, `not_run` ở cuối), `GROUP_SKIP_REASONS`, `MEMORY_SKIP_REASONS`, `FINDING_CODES` — tuple khớp `Literal` tương ứng

- [ ] **Step 1: Viết `test_models.py`** (đọc fixture theo `Path(__file__).parents[2] / "contracts" / "v1" / "examples"`; fixture không validate được thì model sai: sửa model, không sửa fixture)
  - `test_request_example_round_trips` — `AssessmentRequest.model_validate(json.load(...))`; `model_dump(by_alias=True, mode="json")` bằng dict đã đọc
  - `test_result_example_round_trips` — `AssessmentResultView.model_validate(job["result"])` của F-M4-2, dump bằng dict gốc
  - `test_request_rejections` (parametrize, mỗi ca sửa một field của F-M4-1) — field lạ; `files[0].name = "main.cpp"`; hai file trùng tên; `compileCommand = "g++ a.cpp"`; `submitFiles = ["a.exe"]`; `bannedPatterns = ["rule:unknown"]`; `allowedIncludes = ["vector"]`; `studentRef = "x"` → `ValidationError`
  - `test_constants_match_literals` — `VERDICTS == ("time_limit","memory_limit","output_limit","runtime_error","wrong_exit_code","wrong_output","passed","not_run")`; `GROUP_SKIP_REASONS` có `job_time_limit`; `MEMORY_SKIP_REASONS == ("rules_blocked","compile_failed","sanitizer_build_failed","run_incomplete","leak_check_unavailable")` và mỗi hằng bằng `get_args` của `Literal` tương ứng
- [ ] **Step 2: Chạy `.venv/bin/pytest tests/runner/test_models.py -q`** — Expected: FAIL (ImportError)
- [ ] **Step 3: Viết `models.py`**
- [ ] **Step 4: Chạy lại** — Expected: PASS
- [ ] **Step 5: Commit** — `git add -- ai/runner/__init__.py ai/runner/models.py ai/tests/runner/test_models.py && git commit -m "feat(ai): add assessment request and result contract models" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/runner/__init__.py ai/runner/models.py ai/tests/runner/test_models.py`

### Task 4: S1 kiểm tra quy định `ai/runner/rules.py`

**Files:**
- Create: `ai/runner/rules.py`, `ai/tests/runner/test_rules.py`

**Interfaces:**
- Consumes: `parse_cpp` (Task 1); `CheckRules`, `RulesResult`, `RuleViolation` (Task 3)
- Produces (Task 7; m4h):
  - `OUTPUT_IDENTIFIERS = frozenset({"cout","cerr","clog","wcout","wcerr","printf","puts","putchar","fprintf","fputs","perror","vprintf"})`
  - `def check_rules(submitted: Mapping[str, bytes], submit_files: Sequence[str], rules: CheckRules, *, max_file_bytes: int, oversized: Collection[str] = ()) -> RulesResult` (`oversized`: tên file mà bên gọi đã từ chối đọc vì quá cỡ, không có trong `submitted`) — chỉ xét file có tên trong `submit_files`, theo thứ tự `submit_files`; trong một file sắp theo dòng; một vi phạm cho mỗi (mục quy định, dòng)
  - `def blocks_build(result: RulesResult) -> bool` — có `missing_file` hoặc `file_too_large`

**Luật** (C8): thiếu file → `missing_file` (`line=None`, `detail` = tên); quá `max_file_bytes` hoặc tên ∈ `oversized` → `file_too_large` (không phải `missing_file`), không phân tích file đó; `allowed_includes` rỗng thì bỏ kiểm include; `rule:no_main` → định nghĩa tên đúng `main`; `rule:no_output` → `identifiers(OUTPUT_IDENTIFIERS)`; mục định danh khác → `identifiers({mục})`; `has_error` không phải vi phạm.

- [ ] **Step 1: Viết `test_rules.py`** (quy định của đề mẫu: `ai/evaluation/fixtures/sample-spec/spec.md` mục 5.1, 5.3)
  - `test_clean_file_ok` — chỉ include trong danh sách, không `main`, không in → `ok is True`, `violations == []`
  - `test_banned_include_reports_line_and_path` — dòng 3 `#include <vector>` → `RuleViolation(code="banned_include", file="charging.cpp", line=3, detail="<vector>")`
  - `test_quote_and_angle_are_distinct` — `"charging.h"` hợp lệ; `<charging.h>` không có trong danh sách → vi phạm
  - `test_comment_string_rawstring_not_flagged` (Review Focus 1) — `// #include <map>`, `"int main()"`, `R"(std::cout)"` → không vi phạm
  - `test_no_main_rule` — `int main(){}` → `banned_pattern`, `detail="rule:no_main"`; `void A::main(){}` → không
  - `test_no_output_rule` — `std::cerr << x;` và `printf("x")` ở hai dòng → hai vi phạm `rule:no_output`
  - `test_identifier_rule` — `bannedPatterns=["goto_label_x"]`: có ngoài comment → vi phạm; chỉ trong comment → không
  - `test_missing_and_too_large` — thiếu `charging.cpp` → `missing_file`; file 300.000 byte với `max_file_bytes=262144` → `file_too_large`; không có trong `submitted` nhưng có trong `oversized` → chỉ `file_too_large`; `blocks_build(...) is True`
  - `test_unlisted_files_ignored` — `notes.cpp` (không ∈ `submit_files`) có `<map>` → không vi phạm
  - `test_empty_allowed_list_skips_include_check`
- [ ] **Step 2: Chạy `.venv/bin/pytest tests/runner/test_rules.py -q`** — Expected: FAIL
- [ ] **Step 3: Viết `rules.py`**
- [ ] **Step 4: Chạy lại** — Expected: PASS
- [ ] **Step 5: Commit** — `git add -- ai/runner/rules.py ai/tests/runner/test_rules.py && git commit -m "feat(ai): check submission rules with a syntax tree" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/runner/rules.py ai/tests/runner/test_rules.py`

### Task 5: Giải nén an toàn và bố cục zip `ai/runner/archive.py`

**Files:**
- Create: `ai/runner/archive.py`, `ai/tests/runner/zips.py`, `ai/tests/runner/test_archive.py`

**Interfaces:**
- Produces (Task 7, 8; m4b Task 6; m4h Task 1):
  - `class ZipRejected(Exception): code: str; detail: str` — `code` ∈ `not_a_zip`, `encrypted`, `unsupported_compression`, `unsafe_path`, `symlink`, `duplicate_path`, `too_many_entries`, `too_large`
  - `@dataclass(frozen=True) class ZipLimits: max_entries: int = 2000; max_total_bytes: int = 20_971_520`; hằng cả lượt (C6) `MAX_JOB_CASES = 200`, `MAX_JOB_UNCOMPRESSED_BYTES = 104_857_600`
  - `def safe_unzip(data: bytes, limits: ZipLimits) -> dict[str, bytes]` — duyệt `infolist()`; từ chối theo C6; **đếm byte thật**, không tin `file_size`: `ZipFile.open(name)` dừng ở cỡ khai báo rồi ném `Bad CRC-32`, nên mở bằng **bản sao** `copy.copy(info)` có `file_size = max_total_bytes + 2 * 65536`, đọc khúc 65.536 byte và dừng ngay khi tổng cộng dồn vượt `max_total_bytes` → `too_large` (đã chạy trên Python 3.14.7: mục 30 MiB khai `10` → `too_large` sau 21.037.056 byte; mục thật, nén hay không nén, vẫn đọc đủ và CRC sai vẫn bị bắt); `BadZipFile`, `zlib.error`, `EOFError` → `not_a_zip`; bỏ thư mục, `__MACOSX/`, `.DS_Store`; symlink khi `(external_attr >> 16) & 0o170000 == 0o120000`; mã hoá khi `flag_bits & 0x1`; zip64 (`file_size` hay `compress_size` ≥ `0xFFFFFFFF` trong central directory) → `unsupported_compression`
  - `class LayoutError(Exception)` — message dạng `cases/<case>: <lý do>`
  - `def load_starter(files: Mapping[str, bytes], *, max_files: int = 200) -> dict[str, bytes]` — bỏ thư mục gốc duy nhất nếu có
  - `@dataclass(frozen=True) class TestCaseSpec: name: str; args: tuple[str, ...]; stdin: bytes | None; inputs: Mapping[str, bytes]; expected: bytes; exit_code: int`
  - `@dataclass(frozen=True) class GroupFiles: sources: Mapping[str, bytes]; cases: tuple[TestCaseSpec, ...]` (`cases` sắp theo tên)
  - `def load_test_group(files: Mapping[str, bytes], kind: Literal["io", "driver"]) -> GroupFiles` — luật C6
  - `tests/runner/zips.py`: `make_zip(entries: Mapping[str, bytes], *, symlinks: Collection[str] = (), method: int = zipfile.ZIP_DEFLATED) -> bytes`; `patch_central_sizes(data: bytes, name: str, size: int) -> bytes`; `set_encrypted_flag(data: bytes, name: str) -> bytes`

Nguồn: https://docs.python.org/3/library/zipfile.html (đọc 2026-12-11: `extractall` chỉ "attempts to prevent" đường nguy hiểm; `file_size` là số khai báo). Cách nhận symlink qua `external_attr`: (chưa kiểm chứng trên trang), test tự tạo pin hành vi.

- [ ] **Step 1: Viết `test_archive.py`** (Review Focus 2)
  - `test_rejects_unsafe_paths` (parametrize) — `../x`, `/etc/x`, `a\\..\\x`, `a/../../x` → `unsafe_path`
  - `test_rejects_symlink`, `test_rejects_encrypted`, `test_rejects_duplicate`, `test_rejects_not_a_zip` (`b"PK"` cụt)
  - `test_bomb_counted_by_real_bytes` — 30 MiB số 0 nén deflate, `max_total_bytes=20_971_520` → `too_large`
  - `test_lying_size_header_still_rejected` — `patch_central_sizes(..., size=10)` trên mục 30 MiB → `too_large` (không phải `BadZipFile`)
  - `test_honest_entries_read_in_full` — mục nén và không nén đọc đủ byte; sửa một byte dữ liệu → `not_a_zip`
  - `test_too_many_entries` — 2.001 mục 1 byte → `too_many_entries`
  - `test_skips_macos_junk` — `__MACOSX/._a`, `x/.DS_Store` không có trong kết quả
  - `test_starter_strips_single_root` — `initial/main.cpp`, `initial/charging.h` → khoá `main.cpp`, `charging.h`; hai gốc khác nhau → giữ nguyên; 201 file → `LayoutError`
  - `test_io_group_layout` — case `sample` có `args` = `input.txt\n`, `input.txt`, `expected`; case `usage` có `exit_code` = `1`; case `piped` có `input` → `stdin` là bytes đó, `inputs` không chứa `input`
  - `test_io_group_errors` (parametrize) — thiếu `expected`; file `cases/a/out`; tên case `a b`; `args` hai dòng; `exit_code` = `abc`, `-1`, `120` hoặc `300` (`119` hợp lệ); có `src/`; 0 case; 201 case → `LayoutError` có tên case trong message
  - `test_driver_group_layout` — `src/driver.cpp` → `sources`; case có `args` → lỗi; không có `src/` → lỗi
- [ ] **Step 2: Chạy `.venv/bin/pytest tests/runner/test_archive.py -q`** — Expected: FAIL
- [ ] **Step 3: Viết `archive.py`, `zips.py`**
- [ ] **Step 4: Chạy lại** — Expected: PASS
- [ ] **Step 5: Commit** — `git add -- ai/runner/archive.py ai/tests/runner/zips.py ai/tests/runner/test_archive.py && git commit -m "feat(ai): unzip test groups and starter kits safely" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/runner/archive.py ai/tests/runner/zips.py ai/tests/runner/test_archive.py`

### Task 6: So output và đọc báo cáo sanitizer

**Files:**
- Create: `ai/runner/compare.py`, `ai/runner/sanitizer.py`, `ai/tests/runner/test_compare.py`, `ai/tests/runner/test_sanitizer.py`, `ai/tests/runner/data/asan-leak.txt`, `ai/tests/runner/data/asan-overflow.txt`, `ai/tests/runner/data/ubsan.txt`

**Interfaces:**
- Consumes: `CaseDiff` (Task 3)
- Produces (Task 8; m4b Task 3):
  - `def outputs_match(expected: bytes, actual: bytes, mode: Literal["exact", "trim"]) -> bool` — `exact`: bằng từng byte; `trim`: tách theo `\n`, `rstrip(" \t\r\f\v")` từng dòng, bỏ các dòng rỗng ở cuối (spec mục 11.1)
  - `def first_difference(expected: bytes, actual: bytes, mode) -> CaseDiff | None` — dòng đầu khác (đếm từ 1) trên dòng đã chuẩn hoá theo `mode`; giải mã `utf-8`, `errors="replace"`; mỗi phía ≤ 200 ký tự; phía hết dòng → `None`
  - `def parse_sanitizer_findings(stderr: bytes) -> list[tuple[str, str]]` — `(code, summary)`, nhiều nhất một mục mỗi `code`: `ERROR: LeakSanitizer: detected memory leaks` → `memory_leak` (summary: dòng `Direct leak of …` đầu tiên, không có thì `Indirect leak of …`); `ERROR: AddressSanitizer: <loại>` → `memory_error` (summary từ `<loại>` tới hết dòng); dòng chứa `runtime error:` → `undefined_behavior` (phần sau `runtime error: `); summary ≤ 300 ký tự
  - `def leak_check_failed(stderr: bytes) -> bool` — có `LeakSanitizer has encountered a fatal error`

Ba file `data/*.txt` tự viết theo dạng báo cáo trong https://github.com/google/sanitizers/wiki/AddressSanitizerLeakSanitizer và https://github.com/google/sanitizers/wiki/AddressSanitizer (đọc 2026-12-11). Câu chữ của GCC 14 chưa kiểm chứng; m4b Task 3 chạy chương trình rò rỉ thật và đối chiếu.

- [ ] **Step 1: Viết test** (Review Focus 3)
  - `test_trim_ignores_trailing_space_crlf_and_final_blank_lines` — `b"a\r\nb  \n\n"` khớp `b"a\nb"` với `trim`, không khớp với `exact`
  - `test_trim_keeps_inner_blank_lines` — `b"a\n\nb"` không khớp `b"a\nb"`
  - `test_first_difference_line_number` — khác ở dòng 4 → `CaseDiff(line=4, …)`; actual ngắn hơn → `actual is None`; dòng 500 ký tự → cắt 200
  - `test_invalid_utf8_does_not_raise`
  - `test_parse_findings` — ba file mẫu → `memory_leak`, `memory_error` (`heap-buffer-overflow …`), `undefined_behavior`; stderr sạch → `[]`; hai báo cáo leak → một mục; `leak_check_failed(b"==1==LeakSanitizer has encountered a fatal error.")` → `True`, với `asan-leak.txt` → `False`
- [ ] **Step 2: Chạy `.venv/bin/pytest tests/runner/test_compare.py tests/runner/test_sanitizer.py -q`** — Expected: FAIL
- [ ] **Step 3: Viết `compare.py`, `sanitizer.py`**
- [ ] **Step 4: Chạy lại** — Expected: PASS
- [ ] **Step 5: Commit** — `git add -- ai/runner/compare.py ai/runner/sanitizer.py ai/tests/runner/test_compare.py ai/tests/runner/test_sanitizer.py ai/tests/runner/data/asan-leak.txt ai/tests/runner/data/asan-overflow.txt ai/tests/runner/data/ubsan.txt && git commit -m "feat(ai): compare program output and read sanitizer reports" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/runner/compare.py ai/runner/sanitizer.py ai/tests/runner/test_compare.py ai/tests/runner/test_sanitizer.py ai/tests/runner/data/asan-leak.txt ai/tests/runner/data/asan-overflow.txt ai/tests/runner/data/ubsan.txt`

### Task 7: Interface sandbox, `FakeSandbox` và pipeline phần 1 (S1, dựng workspace, S2)

**Files:**
- Create: `ai/runner/sandbox.py`, `ai/runner/pipeline.py`, `ai/tests/runner/test_fake_sandbox.py`, `ai/tests/runner/pipeline_fixtures.py`, `ai/tests/runner/test_pipeline_build.py`

**Interfaces:**
- Consumes: Task 2–6
- Produces — `sandbox.py` (Task 8; m4b; m4h; M5):
  - `WORK_ROOT = "/work"`
  - `@dataclass(frozen=True) class SandboxLimits: wall_s: float; memory_mb: int; cpus: float; pids: int; output_bytes: int; file_size_bytes: int; tmpfs_mb: int`
  - `@dataclass(frozen=True) class SandboxRun: argv: tuple[str, ...]; cwd: str; limits: SandboxLimits; stdin: str | None = None; writable: bool = False; env: Mapping[str, str] = field(default_factory=dict)` — `cwd`, `stdin` tương đối với gốc workspace; `argv[0]` là `g++` hoặc đường tuyệt đối dưới `WORK_ROOT`
  - `@dataclass(frozen=True) class SandboxResult: exit_code: int | None; stdout: bytes; stderr: bytes; timed_out: bool; oom_killed: bool; output_truncated: bool; duration_ms: int`
  - `class SandboxUnavailable(Exception)` — Docker không gọi được, image thiếu; job thử lại
  - `class Workspace(Protocol): def run(self, run: SandboxRun) -> SandboxResult`
  - `class Sandbox(Protocol): image: str; def ping(self) -> None; def workspace(self, files: Mapping[str, bytes]) -> AbstractContextManager[Workspace]`
  - `def check_workspace_path(path: str) -> None` — `ValueError` khi rỗng, tuyệt đối, có `..`, `\` hoặc đoạn rỗng
  - `class FakeSandbox(handler: Callable[[SandboxRun, Mapping[str, bytes]], SandboxResult], *, image: str = "fake@sha256:" + "0" * 64)`: `staged: list[dict[str, bytes]]`, `runs: list[SandboxRun]`, `open_workspaces: int`, `unavailable: bool = False` (`ping()`/`workspace()` ném `SandboxUnavailable` khi `True`)
  - `def fake_result(exit_code: int = 0, stdout: bytes = b"", stderr: bytes = b"", **flags: bool) -> SandboxResult`
- Produces — `pipeline.py` (Task 8; m4b Task 6; m4h; M5):
  - `@dataclass(frozen=True) class GroupInput: snapshot: TestGroupSnapshot; files: GroupFiles`
  - `@dataclass(frozen=True) class CheckInput: request: AssessmentRequest; submitted: Mapping[str, bytes]; starter: Mapping[str, bytes]; groups: Sequence[GroupInput]; oversized: frozenset[str] = frozenset()` (chuyển cho `check_rules`)
  - `@dataclass(frozen=True) class CheckConfig: compile_limits: SandboxLimits; run_limits: SandboxLimits; sanitizer_limits: SandboxLimits; max_submit_file_bytes: int; sanitizer_time_factor: int; log_max_bytes: int = 8192; job_timeout_s: float = 600.0`
  - `class LeaseLost(Exception)`; `SANITIZER_ENV: Mapping[str, str]` — giá trị A6
  - `def run_self_check(inp: CheckInput, sandbox: Sandbox, cfg: CheckConfig, progress: Callable[[str], None], *, clock: Callable[[], float] = time.monotonic) -> AssessmentResultView`
  - `tests/runner/pipeline_fixtures.py`: `make_input(**overrides) -> CheckInput` (request từ F-M4-1, file khung ba file, một nhóm `io` hai case), `make_config() -> CheckConfig`, `scripted(handlers: dict[str, Callable]) -> FakeSandbox` (chọn handler theo `cwd`)

**Thứ tự (phần của task này):** `progress("rules")` → `check_rules` → `blocks_build` thì không mở workspace: `compile.status = "skipped"` (cả `sanitizer`), mọi nhóm `skipped`/`rules_blocked` với `total = số case`, `passed = 0`, `cases = []`, `memory.skippedReason = "rules_blocked"` → ngược lại lập kế hoạch build (A3) và bố cục (A2): `b<k>/` = file khung ∪ file nộp có tên ∈ `submit_files` ∪ `sources` của nhóm `driver`; `g<i>/<case>/` = `inputs` + file `input` khi có `stdin`; mở workspace → `progress("compile")` → biên dịch `b0` (`writable=True`, `cwd="b0"`, `compile_limits`) → biên dịch sanitizer `b0s` (`argv = sanitized()`) → `progress` sau mỗi container. `BuildResult`: `exit_code == 0` và không vượt giới hạn → `ok`; `timed_out` → `time_limit`; `oom_killed` → `memory_limit`; `exit_code == 153` → `output_limit`; còn lại `failed`; `log` = stdout + stderr giải mã `utf-8`/`replace`, giữ `log_max_bytes` byte đầu. `b0` hỏng → sanitizer `skipped`, nhóm dùng `b0` bị `compile_failed`, `memory.skippedReason = "compile_failed"`. **Hạn cả lượt** (C6): `deadline = clock() + job_timeout_s` lấy khi vào hàm; trước mỗi container sau lần biên dịch `b0`, `clock() >= deadline` thì không chạy: bản sanitizer → `status = "skipped"`; build của nhóm `driver` → nhóm `skipped`/`job_time_limit` (`total` = số case, `cases = []`).

- [ ] **Step 1: Viết `test_fake_sandbox.py`** — `FakeSandbox` ghi file đã nạp và từng `SandboxRun`; handler nhận đúng bản file đã nạp; handler ném lỗi → lỗi lan ra và `open_workspaces == 0`; `workspace({"../x": b""})` → `ValueError`; `unavailable=True` → `SandboxUnavailable`
- [ ] **Step 2: Chạy `.venv/bin/pytest tests/runner/test_fake_sandbox.py -q`** — Expected: FAIL (ImportError)
- [ ] **Step 3: Viết `sandbox.py`; chạy lại** — Expected: PASS
- [ ] **Step 4: Viết `test_pipeline_build.py`**
  - `test_rules_blocked_skips_sandbox` — thiếu `charging.cpp` → `FakeSandbox.staged == []`, `compile.status == "skipped"`, nhóm `rules_blocked`, `summary.compile_ok is False`
  - `test_build_overlays_only_submit_files` (Review Focus 5) — `submitted = {"charging.cpp": b"X", "main.cpp": b"EVIL"}`, file khung có `main.cpp` → `staged[0]["b0/charging.cpp"] == b"X"`, `staged[0]["b0/main.cpp"]` là bản của file khung
  - `test_compile_then_sanitizer` — `runs[0].argv == ("g++", "-std=c++17", "-Wall", "-Wextra", "-O2", "-o", "charging", "main.cpp", "charging.cpp")`, `cwd == "b0"`, `writable is True`; `runs[1].argv[-3:] == SANITIZER_FLAGS`, `cwd == "b0s"`
  - `test_compile_failure` — `b0` trả exit 1, stderr `charging.cpp:3:1: error: x` → `compile.ok is False`, `log` chứa dòng lỗi, sanitizer `skipped`, nhóm `compile_failed`, `memory.checked is False`
  - `test_compile_log_truncated` — stderr 20.000 byte → `len(log.encode()) <= 8192`, `log_truncated is True`
  - `test_compile_limits_map_to_status` (parametrize) — `timed_out` → `time_limit`; `oom_killed` → `memory_limit`; exit 153 → `output_limit`
  - `test_driver_group_gets_own_build_and_io_reuses_b0` — nhóm `io` lệnh trùng → không thêm lần biên dịch; nhóm `driver` `-o driver` → `b1/driver.cpp` có trong file nạp, thêm hai lần biên dịch `b1`, `b1s`
  - `test_progress_and_lease_lost` — `progress` ghi `["rules", "compile", …]`; `progress` ném `LeaseLost` ở lần gọi thứ hai → lỗi lan ra, `open_workspaces == 0`
  - `test_deadline_stops_group_builds` — `clock` giả vượt hạn sau `b0` → chỉ một lần biên dịch, `compile.sanitizer.status == "skipped"`, nhóm `driver` `skipped`/`job_time_limit`
  - `test_no_starter` — `starter = {}` → `b0` chỉ có file nộp
- [ ] **Step 5: Chạy `.venv/bin/pytest tests/runner/test_pipeline_build.py -q`** — Expected: FAIL
- [ ] **Step 6: Viết phần S1/S2 của `pipeline.py`** (S3 tạm trả nhóm `ran` với `cases = []`, Task 8 thay)
- [ ] **Step 7: Chạy lại** — Expected: PASS
- [ ] **Step 8: Commit** — `git add -- ai/runner/sandbox.py ai/runner/pipeline.py ai/tests/runner/test_fake_sandbox.py ai/tests/runner/pipeline_fixtures.py ai/tests/runner/test_pipeline_build.py && git commit -m "feat(ai): compile submissions through a sandbox interface" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/runner/sandbox.py ai/runner/pipeline.py ai/tests/runner/test_fake_sandbox.py ai/tests/runner/pipeline_fixtures.py ai/tests/runner/test_pipeline_build.py`

### Task 8: Pipeline phần 2 — S3, bằng chứng bộ nhớ, tóm tắt

**Files:**
- Modify: `ai/runner/pipeline.py`
- Create: `ai/tests/runner/test_pipeline_tests.py`

**Interfaces:**
- Consumes: Task 6, 7
- Produces: `run_self_check` hoàn chỉnh (C3)

**Thứ tự:** `progress("tests")` → mỗi nhóm `ran`, mỗi case theo tên: chạy thường (`io`: `argv = (f"{WORK_ROOT}/b<k>/<exe>", *args)`; `driver`: `(…/<exe>, case.name)`; `cwd = "g<i>/<case>"`; `stdin = "g<i>/<case>/input"` khi có; `writable=False`; `run_limits`) → `verdict` theo C3 (`runtime_error` khi `exit_code is None` hoặc trong 129–192 mà không thuộc các giới hạn; `wrong_exit_code` khi khác mong đợi, kể cả 120, 124 sớm, 255; `wrong_output` theo `outputs_match`) → nếu build sanitizer `ok` **và** verdict không phải `time_limit`/`memory_limit`/`output_limit` thì chạy lại trên `b<k>s` với `sanitizer_limits`, `env=SANITIZER_ENV`, lấy `parse_sanitizer_findings(stderr)` (finding giữ lại cả khi lượt đó không kiểm xong) → `progress("tests")` sau mỗi container. Hết hạn cả lượt → case còn lại `not_run` (`exit_code=None`, `duration_ms=0`, không `diff`, không tính vào 20 case chi tiết). `memory` và `memory_clean` tính đúng luật "Bộ nhớ" của C3: lượt sanitizer bị bỏ, quá giờ, quá bộ nhớ, bị cắt output, chết vì signal, hoặc nhóm không chạy → `run_incomplete`; `leak_check_failed` → `leak_check_unavailable`. `diff`, `stderr` (≤ 1.024 byte, chỉ khi không đạt) cho 20 case không đạt đầu tiên mỗi nhóm; `findings` ≤ 50. Nhóm `driver` build hỏng → `skipped`/`build_failed`, `build` = `BuildResult` của nó. `environment`: `image = sandbox.image`, `run_time_limit_ms = round(run_limits.wall_s * 1000)`, `run_memory_mb`, `output_limit_bytes`, `sanitizer_time_factor`.

- [ ] **Step 1: Viết `test_pipeline_tests.py`**
  - `test_io_case_args_stdin_cwd` — case `sample` (`args = input.txt`) → `SandboxRun(argv=("/work/b0/charging", "input.txt"), cwd="g0/sample", stdin=None, writable=False)`; case có `input` → `stdin == "g0/piped/input"`; `verdict == "passed"`
  - `test_expected_never_staged` (Review Focus 4) — không khoá nào trong `staged[0]` kết thúc bằng `/expected` hay `/exit_code`, không giá trị nào bằng bytes `expected` của case
  - `test_verdict_precedence` (parametrize trên `fake_result`) — `timed_out` + `oom_killed` → `time_limit`; `oom_killed` → `memory_limit`; `output_truncated` → `output_limit`; exit 139, `None` → `runtime_error`; exit 255, 120, 124 (không `timed_out`) → `wrong_exit_code`; exit 1 khi mong 0 → `wrong_exit_code`; exit 2 khi mong 2 và output khớp → `passed`; output sai → `wrong_output` kèm `diff.line`
  - `test_compare_mode_from_group` — cùng output có khoảng trắng cuối dòng: nhóm `trim` đạt, nhóm `exact` không
  - `test_only_twenty_failures_detailed` — 25 case sai → 20 case có `diff`, 5 case `diff is None`
  - `test_sanitizer_findings_do_not_change_verdict` — lượt sanitizer trả `data/asan-leak.txt` → `memory.detected is True`, finding có `group_id`, `case`; `verdict` vẫn `passed`; `summary.memory_clean is False`
  - `test_incomplete_sanitizer_is_not_clean` (parametrize: `timed_out`, `oom_killed`, `output_truncated`, exit 134 không báo cáo) — một lượt hỏng trong hai case, không finding → `memory.checked is True`, `skipped_reason == "run_incomplete"`, `summary.memory_clean is None`; hỏng cả hai → `checked is False`, `memory_clean is None`; có thêm finding ở case kia → `memory_clean is False`
  - `test_lsan_fatal_error_is_not_clean` — stderr có câu fatal của LSan → `checked is True`, `skipped_reason == "leak_check_unavailable"`, `memory_clean is None`
  - `test_all_clean_runs` — mọi lượt sanitizer xong, không finding → `skipped_reason is None`, `memory_clean is True`
  - `test_limit_verdict_skips_sanitizer_run` (parametrize ba verdict giới hạn) — không có `SandboxRun` nào trên `b0s` cho case đó, `memory_clean is None`
  - `test_job_deadline_marks_rest_not_run` — `clock` giả vượt hạn sau case đầu → case sau `not_run`, `tests_total` đủ, không thêm container, `memory_clean is None`
  - `test_sanitizer_build_failure` — `b0s` exit 1 → `memory.checked is False`, `skipped_reason == "sanitizer_build_failed"`, case vẫn chạy lượt thường
  - `test_driver_build_failure_skips_group` — `b1` exit 1 → nhóm `driver` `skipped`/`build_failed`, nhóm `io` vẫn chạy
  - `test_summary_and_environment` — `tests_passed`, `tests_total` cộng mọi nhóm (nhóm bị bỏ vẫn tính `total`); `environment.image == sandbox.image`; `model_dump(by_alias=True, mode="json")` validate lại được
- [ ] **Step 2: Chạy `.venv/bin/pytest tests/runner/test_pipeline_tests.py -q`** — Expected: FAIL
- [ ] **Step 3: Viết phần S3 của `pipeline.py`**
- [ ] **Step 4: Chạy verify của Global Constraints** — Expected: PASS (test `mongo` của M1 chạy với `REQUIRE_MONGO_TESTS=1`); ruff sạch
- [ ] **Step 5: Commit** — `git add -- ai/runner/pipeline.py ai/tests/runner/test_pipeline_tests.py && git commit -m "feat(ai): run test cases and collect memory evidence" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/runner/pipeline.py ai/tests/runner/test_pipeline_tests.py`

---

## Self-review

- **Phủ spec:** S1 mục 11.2 (Task 4: đủ file, include, mẫu cấm, kích thước, không chạy code); S2 (Task 7: đúng lệnh với file khung, thêm lần sanitizer); S3 (Task 8: giới hạn mỗi case, đạt/không đạt, báo rò rỉ); nhóm `io`/`driver` và case đạt mục 11.1 (Task 5–8); regex hay cây cú pháp mục 21 (Task 1, A1). Ràng buộc container mục 12.3 thuộc m4b.
- **Nhất quán kiểu:** `SandboxRun`, `SandboxResult`, `SandboxLimits`, `FakeSandbox`, `fake_result`, `CheckInput`, `CheckConfig`, `LeaseLost`, `run_self_check` cùng tên ở Task 7–8, m4b, m4h và bảng tên M5 của chỉ mục; field model theo C3 (truy cập Python bằng snake_case, JSON camelCase).
- **Review Focus:** 5 mục, test ở Task 1, 4, 5, 6, 7, 8. **Số task:** 8.
