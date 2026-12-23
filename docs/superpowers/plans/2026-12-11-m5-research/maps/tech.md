# M5 tech facts (kiểm chứng 2026-12-11)

Phương pháp. Phiên bản và license lấy từ PyPI/npm JSON ở lượt này; [SDK] là cài vào venv tạm ngoài repo (Python 3.14, macOS arm64) rồi đọc chữ ký hoặc chạy thử; [DOC] là trang đã fetch ở lượt này; [CHẠY] là tôi chạy thật. "(chưa kiểm chứng)" là chưa xác nhận được. Không đọc hay in giá trị nào từ `env.txt`/`.env`. Không chạy lệnh docker. M1 đã kiểm chứng google-genai 3.9.0, groq 1.7.0, langfuse 5.3.0, pymongo 4.20.2, id model Gemini/Groq và embedding: xem `docs/superpowers/plans/2026-12-11-m1-research/maps/tech.md:7-32, :36-39, :85-102, :139-154`, không lặp lại ở đây.

Nguồn yêu cầu: `.superpowers/plans-draft/m5/maps/requirements.md:377-393` (mục 21). Sandbox theo `docs/superpowers/specs/2026-12-10-smartassign-v2-design.md:476`; hàng đợi theo `docs/adr/004*.md` (collection `Job`, nhận job bằng một lệnh cập nhật nguyên tử).

## Bảng tóm tắt (bản ổn định mới nhất ngày 2026-12-11)

| Gói / dịch vụ | Phiên bản | License | Vai trò ở M5 |
|---|---|---|---|
| docker (Docker SDK for Python) | 7.2.0 (2026-07-09) | Apache-2.0 | `runner` điều khiển container |
| image `gcc` (Docker Hub) | 16.2.0, 15.3.0, 14.4.0, 13.5.0; có arm64v8 | GPL (GCC) | biên dịch, chạy test, sanitizer |
| cppcheck | 2.22.0 (2026-09-19) | GPL-3.0 | S4 |
| clang-tidy (LLVM) | 23.1.7 (2026-12-02) | Apache-2.0 kèm LLVM exception (chưa kiểm chứng trang chính thức) | S4, tuỳ chọn |
| lizard | 1.26.1 (2026-11-16) | MIT | S4 độ phức tạp theo hàm |
| pydantic | 2.14.4 (2026-11-19) | MIT | schema đầu ra S5, hợp đồng |
| scikit-learn | 1.10.0 (2026-12-09) | BSD-3 | kappa có trọng số (M6) |
| scipy | 1.18.1 (docs 1.18.0) | BSD | bootstrap CI (M6) |
| numpy | 2.5.5 | BSD-3 và các license thoáng | kèm sklearn/scipy |
| yauzl (npm) | 3.4.0 (2026-06-07) | MIT | NestJS đọc zip cả lớp |
| mongodb (npm) | 7.10.0 | Apache-2.0 | GridFSBucket phía Node (đã dùng ở m1be:154) |
| multer (npm) | 2.5.0; repo đang `^2.1.1` (`backend/package.json:44`) | MIT | upload |
| Langfuse Cloud Hobby | 50k units/tháng | (dịch vụ) | trace S5 |

## 1. Chạy code sinh viên: Docker SDK, image gcc, cờ khoá sandbox

### 1.1 Docker SDK for Python 7.2.0 (Apache-2.0)
URL đã đọc: https://pypi.org/pypi/docker/json, https://docker-py.readthedocs.io/en/stable/containers.html.
- [DOC] `client.containers.run(image, command, detach=True, ...)` nhận: `mem_limit`, `memswap_limit`, `nano_cpus`, `network_mode` (`none`) hoặc `network_disabled=True`, `read_only=True`, `pids_limit`, `security_opt=[...]`, `cap_drop=[...]`, `user`, `tmpfs={path: opts}`, `volumes`, `ulimits=[docker.types.Ulimit(...)]`, `remove`. Không có `stop_timeout` trong `run()` (docs). [SDK] `Container` có `put_archive, get_archive, wait, logs, kill, remove, exec_run, stop`.
- `Container.wait(timeout=...)` trả `{"StatusCode": n}`; hết `timeout` thì ném `requests.exceptions.ReadTimeout` [DOC]. Nghĩa là: hết giờ thật thì ta phải tự `kill()` rồi ghi `timeout`, không dựa vào container tự dừng.
- `put_archive(path, data)`: thư mục đích phải có sẵn, `data` là tar [DOC]. Cách tránh bind-mount: tạo container (không start), `put_archive` file nguồn vào thư mục tmpfs hoặc volume, rồi start.
- Docker CLI tương ứng [DOC https://docs.docker.com/reference/cli/docker/container/run/]: `--pids-limit <int>`, `--ulimit fsize=...`, `--ulimit cpu=...`, `--ulimit nproc=...` (cảnh báo: nproc tính theo user trên Linux, không theo container), `--read-only`, `--tmpfs /tmp:rw,noexec,nosuid,size=..`, `--cap-drop`, `--security-opt no-new-privileges`, `--user uid:gid`, `--stop-timeout`. `--network none` không được trang này mô tả (nhưng spec:476 cần "không mạng"; dùng `network_mode="none"`, mô tả chính thức ở trang network, chưa đọc: chưa kiểm chứng).
- Bộ nhớ [DOC https://docs.docker.com/engine/containers/resource_constraints/]: `--memory` tối thiểu 6m; đặt `--memory-swap` bằng `--memory` để cấm swap; không đặt thì có thể dùng thêm swap bằng đúng `--memory`. Mã thoát 137 và trường `OOMKilled` của inspect: trang không nói (chưa kiểm chứng; kiến thức chung là `attrs["State"]["OOMKilled"]`, phải test trên máy thật).
- Bảo mật [DOC https://docs.docker.com/engine/security/]: khuyến nghị bỏ mọi capability trừ cái cần; container chạy user không đặc quyền thì an toàn hơn. Trang không nói về `no-new-privileges`, read-only rootfs, seccomp mặc định. Container dùng chung kernel host, nên `runner` vẫn là phần nhạy cảm nhất như spec:476 đã ghi.

Phác thảo (một lệnh gọi biên dịch):
```python
import docker
from docker.types import Ulimit
c = docker.from_env()
ct = c.containers.create(
    "gcc:15.3.0", ["sh", "-c", compile_cmd], working_dir="/work",
    user="65534:65534", network_mode="none", read_only=True,
    tmpfs={"/work": "rw,exec,nosuid,size=64m", "/tmp": "rw,noexec,nosuid,size=16m"},
    mem_limit="256m", memswap_limit="256m", nano_cpus=1_000_000_000, pids_limit=64,
    cap_drop=["ALL"], security_opt=["no-new-privileges"],
    ulimits=[Ulimit(name="fsize", soft=10_000_000, hard=10_000_000)],
)
ct.put_archive("/work", tar_bytes); ct.start()
try: code = ct.wait(timeout=wall_s)["StatusCode"]
except Exception: ct.kill(); code = "timeout"
out = ct.logs(stdout=True, stderr=True)[:MAX_OUT]; ct.remove(force=True)
```
Gotcha: `tmpfs` gắn `/work` rỗng đè thư mục; `put_archive` sau `create` vào tmpfs chỉ hoạt động khi container đã có mount (với tmpfs, tar vào trước khi start có thể mất: (chưa kiểm chứng), phải thử; phương án dự phòng là chạy `exec_run` sau start, hoặc dùng volume tạm). Giới hạn output: đọc `logs(stream=True)` và cắt, không `logs()` rồi cắt (tránh hết RAM `runner`).

Lựa chọn so sánh (cho điều khiển Docker):
| | docker SDK 7.2.0 | `subprocess` gọi `docker run` | python-on-whales 0.81.0 (MIT, 2026-03-09) |
|---|---|---|---|
| Hợp spec | spec:539 "giả lập Docker ở biên" dễ mock | phải parse stdout, mã thoát | bọc CLI |
| Phụ thuộc | requests + docker | không | cần CLI docker |
| Công sức | thấp | thấp, test khó hơn | thấp |
Khuyến nghị: docker SDK, một module `sandbox.py` là biên duy nhất (mock được). Lý do: kiểm soát timeout/kill/log theo luồng, có kiểu dữ liệu, test thay bằng fake. Phiên bản cuối 2026-07 nên không phải gói bị bỏ (chưa kiểm chứng tình trạng bảo trì).

### 1.2 Image gcc
URL: https://hub.docker.com/_/gcc. [DOC] tag hiện có `16.2.0/16/latest`, `15.3.0`, `14.4.0`, `13.5.0` và biến thể `-trixie`/`-bookworm`; kiến trúc gồm `arm64v8` (laptop M-series chạy native); kích thước tag mới nhất 541,6 MB. Đề mẫu dùng `-std=c++17` (`ai/evaluation/fixtures/sample-spec/spec.md:294` theo requirements.md:377); mọi bản trên đều hỗ trợ. Khuyến nghị ghim `gcc:14.4.0` hoặc `15.3.0` (cả `@sha256` digest khi build thật) để lệnh biên dịch của đề không đổi giữa các lần chạy (spec:476 "image ghim phiên bản"). Chọn bản nào là quyết định của kế hoạch; chưa kiểm chứng sự khác biệt cảnh báo giữa 14 và 15 với đề mẫu. Cần thêm `cppcheck`, `lizard` vào image `runner` riêng (Dockerfile), không dùng image `gcc` thuần cho S4. Chi phí: image 540 MB tải một lần.

### 1.3 AddressSanitizer + LeakSanitizer
URL: https://clang.llvm.org/docs/AddressSanitizer.html (tài liệu của Clang; GCC dùng cùng cờ `-fsanitize=address`, trang riêng của GCC chưa đọc: chưa kiểm chứng cho GCC).
- [DOC] biên dịch và link với `-fsanitize=address`; thêm `-fno-omit-frame-pointer`, `-O1` trở lên, `-g` trong ví dụ. Khi gặp lỗi: in báo cáo ra stderr và thoát khác 0 (giá trị cụ thể không nêu).
- [DOC] LeakSanitizer bật mặc định trên Linux; trên macOS cần `ASAN_OPTIONS=detect_leaks=1`. Trang này không liệt kê `detect_leaks`, `exitcode`, `log_path`, `halt_on_error` (chạy `ASAN_OPTIONS=help=1` để xem). Dùng tên các biến đó phải kiểm tra bằng lệnh trong image thật (chưa kiểm chứng).
- Rủi ro cần spike: LSan trong container thường cần `ptrace`; với `--cap-drop ALL` có thể báo lỗi nghiêm trọng thay vì báo rò rỉ (chưa kiểm chứng, nhớ từ kinh nghiệm, không có nguồn đã đọc). Spike M4/M5 phải thử một chương trình rò rỉ trong đúng cấu hình sandbox, trên cả arm64 và x86_64.
- Chậm khoảng 2x, dùng nhiều RAM hơn; stack có thể tới 3x [DOC]: đặt `mem_limit` của lần chạy sanitizer cao hơn lần chạy thường.
- Valgrind: không cài trên máy này, không kiểm chứng; không khuyến nghị (arm64 macOS không có, chậm hơn ASan). Khuyến nghị: chỉ ASan+LSan (UBSan tuỳ chọn `-fsanitize=address,undefined`, chưa kiểm chứng trong lượt này).

## 2. Phân tích tĩnh (S4)

### 2.1 cppcheck 2.22.0 (GPL-3.0, GitHub API)
URL: https://cppcheck.sourceforge.io/manual.html, https://api.github.com/repos/danmar/cppcheck/releases/latest, https://api.github.com/repos/danmar/cppcheck/license (SPDX GPL-3.0).
- [DOC] `cppcheck --xml file.cpp 2> out.xml` (XML ra stderr); mỗi phát hiện là `<error id severity msg>` kèm `<location file line>`. `--template='{file},{line},{severity},{id},{message}'` cho dòng văn bản. `--enable=style|all`; `--inline-suppr`; `--suppress=id[:file]`. Mức: error, warning, style, performance, portability, information; rò rỉ nằm ở error [DOC].
- Không đọc được (chưa kiểm chứng): `--error-exitcode`, `--max-ctu-depth`, tuỳ chọn timeout, hành vi khi file lỗi cú pháp. Spec:419 cần luật "cppcheck không có lỗi mức error": lọc `severity == "error"` trong XML.
- License GPL-3.0: ta chỉ chạy như công cụ ngoài, không link vào mã repo, nên không lan license sang repo public; vẫn ghi trong README (đánh giá pháp lý chưa kiểm chứng).
- Cài vào image `runner` bằng gói hệ điều hành hoặc build từ nguồn; phiên bản gói apt có thể cũ hơn 2.22.0 (chưa kiểm chứng).
- Chạy cppcheck cũng là chạy trình phân tích trên code không tin cậy (nó không thực thi code, nhưng đọc `#include`): chạy trong container như bước biên dịch, không mạng.
```
cppcheck --xml --enable=warning,style,performance --inline-suppr=no --language=c++ --std=c++17 -q src/ 2> cppcheck.xml
```
(`--language`, `--std`, `-q`: (chưa kiểm chứng) trong lượt này, xác nhận bằng `cppcheck --help` ở spike.) Lưu ý `--inline-suppr` mặc định tắt [DOC], đừng bật: sinh viên sẽ chèn `// cppcheck-suppress` để tắt cảnh báo.

### 2.2 clang-tidy (LLVM 23.1.7)
URL: https://clang.llvm.org/extra/clang-tidy/, https://api.github.com/repos/llvm/llvm-project/releases/latest.
- [DOC] `-checks='-*,bugprone-*,...'` (tiền tố `-` tắt); `--warnings-as-errors=`; `--export-fixes=f.yaml`; `--experimental-sarif-export=file` (SARIF; `-` ra stdout); cờ biên dịch sau `--`: `clang-tidy a.cpp -- -Iinc -DX`. Trang không có ví dụ `-std=`, nhưng cờ biên dịch đi sau `--` thì `-std=c++17` là một cờ như vậy (chưa kiểm chứng bằng chạy). Nhóm check có `readability-function-size` và `readability-function-cognitive-complexity` [DOC].
- License: trang chỉ ghi copyright; Apache-2.0 with LLVM Exceptions là kiến thức chung (chưa kiểm chứng trong lượt này).
- Gotcha: clang-tidy cần `clang` + thư viện chuẩn khớp; dùng với libstdc++ của image gcc đôi khi lỗi header (chưa kiểm chứng). Cài `clang-tidy` thêm ~ vài trăm MB (chưa kiểm chứng).

### 2.3 lizard 1.26.1 (MIT)
URL: https://pypi.org/project/lizard/ (1.26.1, 2026-11-16, ô license ghi "Freeware (MIT)"), https://github.com/terryyin/lizard, https://raw.githubusercontent.com/terryyin/lizard/master/LICENSE.txt (nội dung là giấy phép MIT; API license của GitHub trả NOASSERTION vì chưa nhận diện).
- [DOC] "works with C++14"; không tiền xử lý hay mở macro, template phức tạp có thể làm lệch dấu ngoặc nhọn; yêu cầu cú pháp đúng.
- [CHẠY] trên `a.cpp` thử: `lizard --csv a.cpp` in dòng `NLOC,CCN,token,PARAM,length,location,file,function,long_name,start,end`; `lizard -C 3 -w a.cpp` in cảnh báo `a.cpp:2: warning: f has 1 NLOC, 5 CCN, ...` (nhận `-C` ngưỡng CCN, `-w` chỉ cảnh báo). Thấy method `A::g`, destructor `A::~A` được nhận diện.
- [CHẠY] API: `r = lizard.analyze_file(path)`; `r.function_list[i]` có `name, cyclomatic_complexity, start_line, end_line, nloc, parameter_count, token_count`; `lizard.analyze_file.analyze_source_code("x.cpp", src)` chạy được (README viết đúng như vậy, không phải typo). Có sẵn `-a` ngưỡng tham số, `-L` độ dài (CLI, chưa chạy). Không cần container: lizard chỉ đọc văn bản, nhưng vẫn chạy trong `runner` để gom bước S4 một chỗ (suy luận).
```python
import lizard
res = lizard.analyze_file(str(path))
worst = max((f.cyclomatic_complexity for f in res.function_list), default=0)
rule_ok = worst <= N   # luật "độ phức tạp vòng của mọi hàm ≤ N" (spec:419)
```
Lựa chọn độ phức tạp theo hàm:
| | lizard | clang-tidy `readability-function-cognitive-complexity` | tự viết (tree-sitter 0.27.0) |
|---|---|---|---|
| Cần biên dịch được | không (chịu code hỏng) | có | không |
| Chỉ số | CCN McCabe (đúng chữ spec) | cognitive complexity (khác) | tuỳ |
| Công sức/dependency | `pip install` 1 gói thuần Python | nặng, phụ thuộc clang | cao |
Khuyến nghị: lizard. Lý do: khớp "độ phức tạp vòng" ở spec:419, chạy được trên code không biên dịch, MIT, một gói. Gotcha: CCN của lizard có đếm `&&`, `||`, `?:` (thử: hàm `f` có `if(a&&b)`, `for`, `if` cho CCN 5 [CHẠY]); ghi rõ vào đề để giảng viên không ngạc nhiên.

## 3. LLM cho S5 và S6 (bổ sung M1; không lặp lại id model)

### 3.1 Đầu ra có cấu trúc bằng Pydantic
- pydantic 2.14.4 (MIT) [PyPI JSON]. Dùng `Model.model_json_schema()` và `Model.model_validate_json(text)`.
- Gemini, google-genai 3.9.0 [SDK]: `GenerateContentConfig` có các field `response_mime_type`, `response_schema`, `response_json_schema`, `temperature`, `seed`. Trang AI Studio https://aistudio.google.com/docs/structured-output chỉ mô tả Interactions API (`response_format={"type":"text","mime_type":"application/json","schema": M.model_json_schema()}`); tức là cách `generate_content` + `response_json_schema` chưa được trang đó xác nhận: smoke test live ở M5 (chưa kiểm chứng bằng gọi thật). Gotcha [DOC]: `minLength/maxLength/minProperties/uniqueItems` bị bỏ im lặng, chỉ `minItems/maxItems` được ép; schema lớn hoặc lồng sâu bị 400 `INVALID_ARGUMENT`; luôn validate lại bằng Pydantic phía ta. Optional/enum/anyOf làm ngữ pháp phức tạp: ưu tiên field bắt buộc.
- Groq https://console.groq.com/docs/structured-outputs [DOC]: `response_format={"type":"json_schema","json_schema":{"name":..,"strict":True,"schema":M.model_json_schema()}}`. Strict (constrained decoding) chỉ có ở `openai/gpt-oss-20b`, `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, `meta-models/muse-spark-open`; strict yêu cầu mọi property nằm trong `required` và mọi object `additionalProperties: false` (optional = union với null); không dùng chung với streaming hay tool use; best-effort có thể 400 nên cần retry. Pydantic mặc định không có `additionalProperties:false`: phải tự thêm khi bật strict (suy luận từ yêu cầu trên).
- Schema đề xuất cho S5 (suy luận, khớp spec:413): `{level:int, reason:str, citations:[{file,line}], suggestion:str}` với `level` là chỉ số trong `levels[]`. Trích dẫn kiểm bằng code (tập `(file, line)` có trong file nộp), không bằng LLM (spec:418).

### 3.2 Hạn mức free tier (thứ ảnh hưởng lịch M5)
- Gemini: free tier áp theo project, không theo key; RPD đặt lại lúc nửa đêm giờ Pacific [DOC https://aistudio.google.com/docs/rate-limits]. Con số RPM/TPM/RPD cho Flash/Flash-Lite: trang không liệt kê (chưa kiểm chứng); chủ đồ án ghi từ AI Studio theo M0 (`docs/superpowers/plans/2026-12-11-m0-foundation.md:35`). Giá [DOC https://aistudio.google.com/docs/pricing]: `gemini-3.5-flash-lite` free ở bậc Standard (input/output miễn phí) kèm "nội dung được dùng để cải thiện sản phẩm Google"; bậc trả phí không dùng; trả phí $0,30/1M input, $2,50/1M output. `gemini-3.6-flash` free tới 2026-12-31, từ 2027-01-01 giá trả phí $1,50/$7,50 (trước đó $0,75/$3,75). Batch/Flex/Priority không có ở free. Hệ quả: S5 trên bài thật của sinh viên qua Gemini free là gửi dữ liệu cho Google dùng huấn luyện: khớp cảnh báo ở spec:66 và quy tắc ẩn danh spec:419-420.
- Groq: bảng ở https://console.groq.com/docs/rate-limits là mức "Developer plan" cho `openai/gpt-oss-120b` và `-20b`: 30 RPM, 1K RPD, 8K TPM, 200K TPD (cả hai model). Số của gói Free không có trên trang (chưa kiểm chứng); lấy ở trang Limits trong tài khoản. Header: `x-ratelimit-*-requests` (theo ngày), `x-ratelimit-*-tokens` (theo phút), `retry-after` chỉ có khi 429; token cache không tính. 8K TPM là hạn chế thật: một prompt S5 có code + rubric có thể vượt, phải cắt theo số token.
- Hệ quả thiết kế (suy luận): một bài, vài tiêu chí `review` => gom các tiêu chí vào một lần gọi, đo token trước khi gọi, backoff theo `retry-after`, chạy lớp 20-30 bài tuần tự.

### 3.3 Langfuse Cloud Hobby
URL https://langfuse.com/pricing: 50k billable units/tháng (mỗi trace, observation, score, facet là một unit), dữ liệu truy cập 30 ngày, 2 user, project không giới hạn, không cần thẻ, 30 req/phút General API; self-host miễn phí qua Docker Compose (license chưa nêu ở trang). Một job S5 có thể tạo vài chục observation: 20-30 bài đo đồng thuận tốn ít, nhưng đo lặp 3 lần (plan:62) nhân ba: theo dõi unit. SDK: xem m1/maps/tech.md:139 (v5, `tracing_enabled=False` chạy được không cần key).

## 4. Hàng đợi Job, GridFS, zip

### 4.1 Nhận job nguyên tử (ADR 004)
- [SDK] PyMongo 4.20.2: `AsyncCollection.find_one_and_update(filter, update, projection=None, sort=None, upsert=False, return_document=..., ...)`; `from pymongo import ReturnDocument` → `ReturnDocument.AFTER`.
- [DOC https://www.mongodb.com/docs/manual/reference/method/db.collection.findOneAndUpdate/] có `sort`, `returnDocument: "after"`, `upsert` nên có unique index; trang không nêu thẳng "nguyên tử" (nhưng là thao tác trên một tài liệu: chưa kiểm chứng câu chữ chính thức, xem trang Concurrency của MongoDB).
```python
now = datetime.now(UTC)
job = await jobs.find_one_and_update(
    {"status": {"$in": ["queued", "running"]}, "type": {"$in": MY_TYPES},
     "$or": [{"lockedUntil": None}, {"lockedUntil": {"$lt": now}}]},
    {"$set": {"status": "running", "lockedUntil": now + LEASE, "workerId": wid},
     "$inc": {"attempts": 1}},
    sort=[("createdAt", 1)], return_document=ReturnDocument.AFTER)
```
Idempotent: `idempotencyKey` có unique index (ví dụ `eval:{submissionId}:{sha256}`); `insert` trùng ném `DuplicateKeyError`, bắt rồi trả job cũ (spec:429). Index `{status:1, lockedUntil:1, createdAt:1}` (suy luận). Đây là mã tự viết (adr004 xác nhận).

### 4.2 GridFS
[SDK] `gridfs.asynchronous` có `AsyncGridFSBucket`, `AsyncGridFS`, `AsyncGridIn`, `AsyncGridOut`: `ai-worker`/`runner` đọc bằng `AsyncGridFSBucket`; Node đã dùng `mongodb` 7.10.0 `GridFSBucket` (m1be:154). Atlas free 0,5 GB (spec:65): bài nộp vài KB nên đủ, nhưng zip test và image không vào GridFS. `GridFSBucket` mặc định chunk 255 KB (chưa kiểm chứng trong lượt này).

### 4.3 Đọc zip
Python (zip test, `initial.zip`, `runner`): `zipfile` thư viện chuẩn. URL https://docs.python.org/3/library/zipfile.html (docs 3.15): `extract/extractall` làm sạch tên (bỏ `..`, ký tự đầu `/`), `zipfile.Path` thì không; cảnh báo zip bomb; `file_size`/`compress_size` trong header không đáng tin, phải đếm byte thực khi đọc; dùng `open()` theo luồng, không `read()` cả tệp; header UTF-8 thắng `metadata_encoding` (tên thư mục sinh viên tiếng Việt từ Windows có thể lỗi mã: chưa kiểm chứng, test với tên có dấu). Trang có đoạn mẫu `safe_extract` (đếm entry, tổng byte thực, tỉ lệ nén, mở `xb` không ghi đè): dùng làm khuôn.
Node (zip cả lớp ở NestJS, mỗi thư mục cấp một là một sinh viên, spec:443):
| | yauzl 3.4.0 (MIT, dep `pend`, ~110 KB) | adm-zip 0.6.1 (MIT) | fflate 0.8.4 (MIT) |
|---|---|---|---|
| Kiểu | đọc theo luồng, từng entry | đọc cả vào RAM | đọc cả/luồng |
| An toàn với zip lớn | tốt (đọc lười, tự ép giới hạn) | kém | trung bình |
| Công sức | trung bình (API callback, cần promisify) | thấp | thấp |
(chưa kiểm chứng nội dung README/giới hạn của ba gói; chỉ có version, license, ngày từ npm registry.) Jszip bị loại vì license kép `MIT OR GPL-3.0-or-later`. Khuyến nghị: yauzl cho zip cả lớp, kèm `@types/yauzl` 3.4.0; ép số entry, tổng byte thực, tên entry (cấm `..`, đường dẫn tuyệt đối). Nếu muốn giảm code Node: chỉ lưu zip vào GridFS rồi để job Python tách (một nơi dùng `zipfile`); đây là quyết định kiến trúc cho planner, vì "mỗi collection một service ghi" (spec:121). Multer 2.5.0 MIT đã có (`backend/package.json:44` `^2.1.1`), cần đặt `limits.fileSize`.
Băm: `hashlib.sha256` (Python) và `crypto.createHash('sha256')` (Node) là thư viện chuẩn, không cần gói (kiến thức chung, chưa kiểm chứng bằng trang).

## 5. Chống prompt injection (S5)
URL https://genai.owasp.org/llmrisk/llm01-prompt-injection/ (OWASP LLM01:2025): giảm thiểu gồm hạn chế vai trò trong system prompt, kiểm định dạng đầu ra bằng code tất định, tách và đánh dấu nội dung bên ngoài, thử đối kháng thường xuyên; injection gián tiếp qua file là đúng trường hợp comment trong code (plan:115). Hợp với spec:416-421: vùng phân cách, schema ép, kiểm trích dẫn, bộ "bài tấn công". Không có biện pháp nào chặn tuyệt đối (suy luận); số đo là tỉ lệ đổi mức ở M6. Bài báo "spotlighting" (chưa đọc) và hướng dùng thẻ phân cách ngẫu nhiên mỗi lần chạy: (chưa kiểm chứng).

## 6. Số liệu cho M6 (M5 chỉ cần lưu đủ dữ liệu)
- Weighted kappa [DOC https://scikit-learn.org/stable/modules/generated/sklearn.metrics.cohen_kappa_score.html, sklearn 1.10.0]: `cohen_kappa_score(y1, y2, *, labels=None, weights=None, sample_weight=None, replace_undefined_by=np.nan)`; `weights` là `None`, `'linear'` hoặc `'quadratic'`; trả giá trị từ -1 đến 1; đối xứng; trả NaN kèm `UndefinedMetricWarning` khi không xác định (một người cho toàn cùng một mức: sẽ xảy ra với 20-30 bài, nhớ truyền `labels=[0,1,2,3]` cố định). Khuyến nghị `weights="quadratic"` hoặc `"linear"` cho mức có thứ tự (chọn nào là việc của kế hoạch M6; trang không cho công thức). Mức của `review` là 0..3 (spec:399-400) nên `labels=[0,1,2,3]`.
```python
from sklearn.metrics import cohen_kappa_score
k = cohen_kappa_score(human, tool, labels=[0, 1, 2, 3], weights="quadratic")
```
- Bootstrap [DOC https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.bootstrap.html, SciPy 1.18.0]: `scipy.stats.bootstrap(data, statistic, *, n_resamples=9999, paired=False, confidence_level=0.95, method='BCa', rng=...)`; `data` là tuple các mảng; `paired=True` dùng chỉ số mẫu lại chung cho mọi mảng (đúng cho cặp mức người–công cụ); trả `.confidence_interval.low/.high`. Gotcha: BCa có thể ra NaN với phân phối suy biến (kappa trên 20-30 bài rất dễ suy biến: khi đó dùng `method='percentile'`); `random_state` đã thay bằng `rng` từ 1.15.0.
```python
from scipy.stats import bootstrap
r = bootstrap((human, tool), lambda h, t: cohen_kappa_score(h, t, labels=[0,1,2,3], weights="quadratic"),
              paired=True, vectorized=False, method="percentile", rng=0)
lo, hi = r.confidence_interval
```
(Cú pháp trên chưa chạy; `vectorized=False` theo mô tả tham số.) Khuyến nghị cho M5: chỉ đưa `scikit-learn` và `scipy` vào extras `eval` của `ai/pyproject.toml` ở M6, không vào M5. Precision/recall: `sklearn.metrics.precision_recall_fscore_support` (chưa kiểm chứng trong lượt này), hoặc tự tính vì chỉ là đếm.
- Venv thử ở M5 đã cài thành công scikit-learn 1.10.0, scipy, numpy trên Python 3.14 [CHẠY]; `ai/pyproject.toml` hiện `requires-python = ">=3.12"` (`ai/pyproject.toml:9`), sklearn 1.10.0 cần >=3.12: khớp.

## 7. Khung tham chiếu
- ABET: https://www.abet.org/accreditation/accreditation-criteria/criteria-for-accrediting-computing-programs-2025-2026/. Criterion 4 yêu cầu chương trình dùng quy trình có tài liệu để đánh giá chuẩn đầu ra; trang KHÔNG nêu ngưỡng phần trăm nào, nên câu "các chương trình theo ABET thường đặt 60–70%" ở spec:425 chưa có nguồn đã đọc: đề nghị sửa thành "ngưỡng do giảng viên chọn, mặc định 0,6 là lựa chọn của đồ án" hoặc để "(chưa kiểm chứng)". Đây là điều chỉnh cho spec, ngoài phạm vi file này.
- Luật Bảo vệ dữ liệu cá nhân số 91/2025/QH15, thông qua 2025-06-26, hiệu lực 2026-01-01; chủ thể có quyền biết, đồng ý hoặc rút lại, truy cập, sửa, xoá, phản đối (Điều 4) [kết quả tìm kiếm tổng hợp từ thuvienphapluat.vn, luatvietnam.vn, sbv.gov.vn; trang toàn văn trả 403 khi fetch nên chưa đọc trực tiếp]. Nghị định xử phạt 330/2026/NĐ-CP hiệu lực 2026-08-19 chỉ có trong kết quả tìm kiếm (chưa kiểm chứng). Phù hợp với `DELETE /me/data` và thông báo đồng ý ở spec:472.

## 8. Khuyến nghị tóm tắt cho kế hoạch M5
1. Sandbox: docker SDK 7.2.0 một module biên, image `gcc` ghim (14.4.0 hoặc 15.3.0), cờ khoá theo spec:476; spike LSan dưới `--cap-drop ALL` trước khi cam kết "báo cáo rò rỉ".
2. S4: cppcheck (lọc `severity=="error"`, không bật `--inline-suppr`) + lizard (CCN, API Python); clang-tidy để sau, chỉ khi còn thời gian.
3. S5: Pydantic schema; Gemini chính, Groq `gpt-oss-120b` strict mode dự phòng; kiểm trích dẫn bằng code; cắt prompt theo token vì Groq dev 8K TPM.
4. Hàng đợi: `find_one_and_update` + `lockedUntil` + unique `idempotencyKey`.
5. Zip: `zipfile` (Python) theo khuôn `safe_extract`; yauzl nếu NestJS tách zip cả lớp.
6. M6: sklearn `cohen_kappa_score(labels=[0,1,2,3], weights=...)` + `scipy.stats.bootstrap(paired=True, method="percentile")`.

## Việc còn mở (cần chủ đồ án hoặc spike)
- RPM/RPD thật của Gemini free và Groq free cho model đã chọn (không đọc được từ trang công khai ở lượt này).
- Spike một ngày: container gcc với đúng cờ sandbox, chương trình rò rỉ, chương trình lặp vô hạn, chương trình fork, chương trình ghi output lớn; đo OOM và thời gian; trên arm64 và x86_64.
- Xác nhận cờ cppcheck (`--language`, `--std`, `-q`, mã thoát) bằng `--help` trong image thật; cài thử `cppcheck` vì máy này không có (`which cppcheck` rỗng).
- Gọi thật `generate_content` với `response_json_schema` bằng Pydantic.
