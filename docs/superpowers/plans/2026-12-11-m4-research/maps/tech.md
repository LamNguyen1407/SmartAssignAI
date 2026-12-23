# M4 tech facts (kiểm chứng 2026-12-11)

> **Ghi chú nghiên cứu (2026-12-11), không phải chỉ dẫn thực thi.** Số dòng của spec và code theo commit lúc soạn, có thể lệch HEAD. Khác nhau thì [chỉ mục M4](../../2026-12-11-m4-index.md) và hợp đồng thắng. Mọi chỗ viết "hỏi chủ repo" đã được trả lời ở mục quyết định của chỉ mục.

Phương pháp. [SDK] = cài vào venv tạm ở scratchpad ngoài repo (Python 3.14.7) rồi chạy hoặc introspect. [DOC] = trang đã fetch trong lần chạy này. "(chưa kiểm chứng)" = chưa xác nhận được. Không chạy lệnh docker nào, không đọc env.txt/.env. Phần M1 đã kiểm (FastAPI, PyMongo async tổng quan, Atlas local, testcontainers atlas-local) chỉ tham chiếu `docs/superpowers/plans/2026-12-11-m1-research/maps/tech.md` mục 6 (dòng 156), không lặp lại.

Fact của repo: `backend/package.json:44` multer ^2.1.1, `:33` @nestjs/platform-express ^10, `:31` @nestjs/mongoose ^11.0.3, `:43` mongoose ^8.18.2; `frontend/package.json:21` @tanstack/react-query ^5.90.7, `:22` antd ^6.0.0-alpha.3; `ai/pyproject.toml:9` dependencies chỉ có httpx, `:12` dev có pytest>=8,<9 và ruff, `:23` py312.

## Bảng tóm tắt

| Thành phần | Phiên bản / trạng thái | License | Nguồn |
|---|---|---|---|
| docker (docker-py) | 7.2.0 | Apache-2.0 | pypi.org/pypi/docker/json, [SDK] |
| tree-sitter | 0.27.0 (py>=3.11) | MIT | pypi.org/pypi/tree-sitter/json, [SDK] |
| tree-sitter-cpp | 0.23.4 (upload 2024-11-11) | MIT | pypi.org/pypi/tree-sitter-cpp/json |
| libclang (PyPI) | 18.1.1 (2024) | Apache-2.0 (README: with LLVM-exception) | pypi.org/pypi/libclang/json |
| testcontainers | 4.15.0 | Apache-2.0 | [SDK] pip show |
| pymongo (kèm gridfs) | 4.20.2 | (chưa kiểm chứng) | [SDK] |
| scikit-learn | 1.10.0 (docs stable) | (chưa kiểm chứng) | scikit-learn.org [DOC] |
| @nestjs/throttler | 6.8.0, peer Nest 7..12 | MIT | registry.npmjs.org/@nestjs/throttler/latest |
| multer | repo ^2.1.1 | MIT | github.com/expressjs/multer |
| Docker Engine trên runner Ubuntu 24.04 | 28.0.4 | Apache-2.0 (chưa kiểm chứng) | github.com/actions/runner-images Ubuntu2404-Readme |
| image `gcc` chính thức | 16.2.0 latest; 15.3.0, 14.4.0, 13.5.0, 12.5.0 | GPL (GCC, chưa kiểm chứng trên trang) | hub.docker.com/_/gcc |

Lệch cần planner biết: `@nestjs/mongoose` 12.0.2 đòi Nest 11 ([DOC] registry.npmjs.org/@nestjs/mongoose/latest) trong khi platform-express đang ^10 (`backend/package.json:31,33`); peer của bản ^11.0.3 đang dùng chưa kiểm (chưa kiểm chứng).

## 1. Chạy container sandbox

| | docker-py 7.2.0 | Docker CLI qua `asyncio.subprocess` | testcontainers |
|---|---|---|---|
| Hợp với | job có timeout, đọc log, copy file | cờ đúng như tài liệu, dễ debug | chỉ cho test |
| Chi phí | 0 | 0 | 0 |
| Công sức | thấp; API blocking nên bọc `asyncio.to_thread` | thấp; phải truyền list, không `shell=True` | không dùng cho prod |

Khuyến nghị: docker-py cho `runner`. Cờ là tham số có kiểu, không có đường injection qua shell, lấy được `StatusCode` và log tách stdout/stderr. Bản thiết kế chỉ giả lập Docker ở biên ngoài (spec:539), nên một interface `Sandbox` với bản docker-py và bản giả là đủ.

Tên tham số `containers.run(image, command=None, stdout=True, stderr=False, remove=False, **kwargs)` ([DOC] docker-py.readthedocs.io/en/stable/containers.html, chữ ký khớp [SDK]):
- mạng: `network_mode="none"` (hoặc `network_disabled=True`)
- hệ file: `read_only=True`, `tmpfs={"/tmp": "rw,noexec,nosuid,size=64m"}`, `working_dir`, `volumes`
- quyền: `cap_drop=["ALL"]`, `security_opt=["no-new-privileges"]`, `user="65534:65534"`
- giới hạn: `pids_limit`, `mem_limit`, `memswap_limit` (bằng `mem_limit` thì tắt swap, [DOC] docs.docker.com/engine/containers/resource_constraints/), `nano_cpus` (không có tham số `cpus`; `cpu_count`/`cpu_percent` chỉ cho Windows), `ulimits=[docker.types.Ulimit(name=..., soft=..., hard=...)]`
- vòng đời: `detach=True`; `Container.wait(timeout=)` trả dict có `StatusCode`; `logs(stdout, stderr, stream)`; `kill()` mặc định SIGKILL; `put_archive(path, data)`; `get_archive(path)`; `stop(timeout=10)`.

Ý nghĩa cờ ([DOC] docs.docker.com/reference/cli/docker/container/run/):
- `--ulimit <type>=<soft>[:<hard>]` có `fsize`, `nproc`, `nofile`. Gotcha: `nproc` tính theo user chứ không theo container, nên các container cùng UID cộng dồn. Dùng `--pids-limit` làm giới hạn chính (`-1` là không giới hạn).
- `--tmpfs` nhận đúng tuỳ chọn của `mount -t tmpfs -o`.
- `--init` bật init (tini) thu hồi tiến trình con; `--stop-timeout` mặc định 10 giây trên Linux.
- Seccomp mặc định kiểu allowlist, chặn khoảng 44/300+ syscall; `ptrace` chỉ bị chặn trước kernel 4.8, sau đó cho phép nhưng vẫn cần `CAP_SYS_PTRACE` ([DOC] docs.docker.com/engine/security/seccomp/). Giữ profile mặc định, không viết profile riêng ở M4.
- Giới hạn bộ nhớ phải đi kèm `-m`; không dùng `--oom-kill-disable` ([DOC] resource_constraints).

Sketch:

```python
import docker
from docker.types import Ulimit
c = docker.from_env().containers.run(
    "gcc@sha256:<digest>", ["/bin/sh", "-c", "g++ -std=c++17 -o /tmp/a main.cpp"],
    network_mode="none", read_only=True, tmpfs={"/tmp": "rw,nosuid,size=64m"},
    cap_drop=["ALL"], security_opt=["no-new-privileges"], user="65534:65534",
    pids_limit=64, mem_limit="512m", memswap_limit="512m", nano_cpus=1_000_000_000,
    ulimits=[Ulimit(name="fsize", soft=10_000_000, hard=10_000_000)], detach=True)
try:
    code = c.wait(timeout=30)["StatusCode"]
finally:
    c.remove(force=True)
```

Gotchas:
- Khi `wait(timeout=)` hết giờ, lỗi ném ra là lỗi của lớp HTTP bên dưới (loại chính xác chưa kiểm chứng): bắt rộng, `kill()`, rồi `remove(force=True)` trong `finally`. Mỗi lần biên dịch hoặc chạy là container mới (spec:476).
- Ghim image bằng digest `@sha256:` (spec:476 "image ghim phiên bản"). Image `gcc` có amd64 và arm64v8 ([DOC] hub.docker.com/_/gcc), digest khác theo kiến trúc; Mac arm và CI amd64 cần hai digest hoặc ghim theo tag rồi kiểm digest khi pull (planner chọn).
- docker-py chặn event loop: dùng `asyncio.to_thread`.
- Docker Desktop Mac chạy trong VM Linux nên cờ cgroup có hiệu lực, nhưng số đo thời gian/bộ nhớ không đại diện máy chấm thật (chưa kiểm chứng).

Image: dùng `gcc` chính thức (Debian trixie/bookworm). Bản g++ phụ thuộc O4 (requirements.md mục 17); `-std=c++17` chạy được từ GCC 12 trở lên (chưa đối chiếu lại với trang tài liệu GCC), nên 13 hoặc 14 là an toàn. Image này không chắc có Valgrind (chưa kiểm chứng): nếu dùng phải dựng image riêng từ `gcc` cộng gói `valgrind`.

## 2. Docker socket và quyền của runner (K5)

- [DOC] docs.docker.com/engine/security/: "only trusted users should be allowed to control your Docker daemon". Trang không nói thẳng "socket = root" nhưng giải thích container có thể được chia sẻ thư mục host không giới hạn quyền, nên quyền điều khiển daemon là rất cao. Khớp spec:476 ("phần nhạy cảm nhất").
- Nên chạy `runner` thành tiến trình trực tiếp trên host của user, để nó gọi Docker qua socket của user, thay vì mount `docker.sock` vào một container khác. Docker-in-Docker cần `--privileged` (chưa kiểm chứng trong lần chạy này).
- Atlas custom role ([DOC] mongodb.com/docs/atlas/security-add-mongodb-roles/): tạo ở Database & Network Access > Custom Roles, nhóm Collection Actions, phải chỉ rõ database và collection; tối đa 20 role mỗi user, 100 role mỗi project mặc định; thay đổi mất tới 30 giây trên Free/Flex. Trang không nêu giới hạn riêng cho M0 nên "Free dùng được custom role" mới suy ra gián tiếp: coi là (chưa kiểm chứng) tới khi tạo thử (O5). Quyền tối thiểu của runner: `find` trên collection GridFS (`<bucket>.files`, `<bucket>.chunks`), `find`+`update` (và `insert` nếu runner tạo bản ghi) trên `Job`. Tên bucket và collection thật lấy từ spec/backend (chưa đọc ở đây).
- Giới hạn M0 ([DOC] mongodb.com/docs/atlas/reference/free-shared-limitations/): 0,5 GB (tính BSON và index), 500 kết nối, 100 thao tác đọc/ghi mỗi giây (bị throttle), 10 GB vào và 10 GB ra mỗi 7 ngày, 100 database và 500 collection, `allowDiskUse` bị bỏ qua. Trang không nhắc GridFS. Hệ quả: zip nhóm test và log phải nhỏ; poll tiến độ không được quá dày.

## 3. Sanitizer, LeakSanitizer, Valgrind (K4)

[DOC] gcc.gnu.org/onlinedocs/gcc/Instrumentation-Options.html: `-fsanitize=address`, `-fsanitize=undefined`, `-fsanitize=leak` (LSan độc lập), `-fno-sanitize-recover` (chỉ báo lỗi đầu tiên rồi thoát mã khác 0), `-fno-omit-frame-pointer` cho stack trace tốt hơn.

[DOC] github.com/google/sanitizers/wiki/AddressSanitizerLeakSanitizer: LSan nằm trong ASan, chạy ở cuối tiến trình, mặc định bật trên Linux x86_64 (macOS cần `ASAN_OPTIONS=detect_leaks=1`); `detect_leaks=0` để tắt; `LSAN_OPTIONS` có `exitcode` (mặc định 23), `max_leaks`, `suppressions`, `report_objects`. Trang này không nói về ptrace hay Docker.

Rủi ro ptrace: kết quả tìm kiếm web nói LSan báo lỗi fatal khi chạy trong container thiếu `SYS_PTRACE`, cách sửa thường dùng là `--cap-add SYS_PTRACE` (jvns.ca/blog/2020/04/29/why-strace-doesnt-work-in-docker/ và gitlab.gnome.org/Infrastructure/Infrastructure/-/issues/370, chỉ đọc qua tóm tắt tìm kiếm, chưa đọc trực tiếp). Nếu đúng thì mâu thuẫn "bỏ hết capability" (spec:476). Bắt buộc spike trên Docker thật trước khi chốt:
1. Biên dịch `-fsanitize=address,undefined` một chương trình rò rỉ cố ý, chạy với `cap_drop=["ALL"]`, xem LSan báo rò rỉ hay báo lỗi fatal.
2. Nếu fatal: hoặc tắt `detect_leaks` ở S3 và bắt rò rỉ bằng Valgrind `--leak-check=full` ở lượt riêng, hoặc chỉ cấp `SYS_PTRACE` cho lượt LSan (không cho lượt chạy test chính). Cả hai là đề xuất, chưa kiểm chứng.

Valgrind memcheck ([DOC] valgrind.org/docs/manual/mc-manual.html): `--leak-check=full` in từng rò rỉ (mặc định `summary`); `--errors-for-leak-kinds` mặc định `definite,possible`. Phần đã đọc không nói về `--error-exitcode`, hệ số chậm, hay license (GPL là kiến thức chung, chưa kiểm chứng trên trang); đừng ghi hệ số chậm vào tài liệu. Trang runner-images Ubuntu 24.04 không liệt kê Valgrind.

Khuyến nghị (ASan+UBSan vs Valgrind): giữ ASan+UBSan làm chính vì spec:409 chỉ cần một lần biên dịch thêm có sanitizer để lấy bằng chứng bộ nhớ; chuyển sang Valgrind nếu spike thất bại.

## 4. S1: kiểm tra quy định không chạy code (include, main, mẫu cấm)

| | regex | tree-sitter + tree-sitter-cpp | libclang (`clang.cindex`) |
|---|---|---|---|
| Version | thư viện chuẩn | 0.27.0 + 0.23.4 | 18.1.1 |
| License | n/a | MIT + MIT | Apache-2.0 |
| Cài | không | wheel, không cần toolchain | wheel có libclang lớn; parse chính xác cần include path đúng |
| Độ chính xác | bị comment/chuỗi đánh lừa | đúng cú pháp, chịu lỗi, không cần header | chính xác ngữ nghĩa nhưng cần biên dịch được |
| Công sức | thấp, rủi ro cao | trung bình | cao |

Khuyến nghị: tree-sitter + tree-sitter-cpp. S1 "không chạy code" (spec:409), phải chạy được trên code không biên dịch nổi, và `#include`/`main` trong comment hay chuỗi không được tính. Bộ bài tấn công sẽ đánh lừa regex.

Đã chạy [SDK] với tree-sitter 0.27.0 và tree-sitter-cpp 0.23.4:

```python
import tree_sitter_cpp as t
from tree_sitter import Language, Parser, Query, QueryCursor
L = Language(t.language()); parser = Parser(L)
tree = parser.parse(src_bytes)  # bytes
q = Query(L, """
(preproc_include path: (_) @inc)
(function_definition declarator: (function_declarator declarator: (_) @fn))
(array_declarator) @arr
(preproc_def name: (identifier) @macro)
(call_expression function: (_) @call)""")
caps = QueryCursor(q).captures(tree.root_node)  # dict: tên capture -> list[Node]
```

Kết quả trên mẫu có `#include <vector>`, `#include "charging.h"`, `#define TESTING 1`, hàm `main`, mảng `a[3]`, `printf`:
- `inc` trả `<vector>` (node type `system_lib_string`) và `"charging.h"` (node type `string_literal`): phân biệt ngoặc nhọn và nháy kép qua `node.type`. Đây là đầu vào cho G24 (sample:301); định dạng `allowedIncludes[]` vẫn thuộc O2.
- `fn` trả `main` và `f`; `arr` bắt `a[3]`; `macro` bắt `TESTING`; `call` bắt `printf`; `tree.root_node.has_error` là False. Cờ `has_error` chỉ báo cú pháp lỗi, đừng từ chối bài chỉ vì cờ này (S2 báo lỗi biên dịch).
- README py-tree-sitter ([DOC] github.com/tree-sitter/py-tree-sitter) dùng cùng API: `Language(...)`, `Parser(lang)`, `Query(lang, str)`, `QueryCursor(query).captures(node)` (dict) và `.matches()`.
- Gotcha: tree-sitter không mở rộng macro, nên `#define X int` rồi `X main()` có thể không nhận ra hàm; đây là điểm yếu cho luật "không chứa hàm main" (sample:287) và cho biến thể "cú pháp cấm" (G25). Cách giảm: bộ bài tấn công phải có ca này, và S2 biên dịch bắt phần còn lại.
- Gotcha: `std::cout << x` là toán tử, không phải `call_expression`, nên luật "không in ra màn hình" phải kiểm cả `printf/puts/putchar` lẫn `cout`/`std::cout`. Mẫu thử chỉ bắt `printf`.
- Chạy Python với `-I` khi đọc bài nộp. `ai/pyproject.toml:23` target py312, tree-sitter 0.27.0 đòi py>=3.11: tương thích.

## 5. Kiểm tra và giải nén zip (G23)

Thư viện chuẩn `zipfile`, không cần dependency ([DOC] docs.python.org/3/library/zipfile.html):
- `extractall` cảnh báo "Never extract archives from untrusted sources without prior inspection"; module "attempts to prevent" tên tuyệt đối và `..`: là giảm thiểu, không bảo đảm.
- Decompression bomb có thể làm đầy đĩa (có trên trang).
- `ZipInfo.file_size`/`compress_size` là kích thước khai báo trong file (trang chỉ định nghĩa, không cảnh báo); suy luận của tôi là người nộp ghi được các số này nên không dựa vào chúng để chặn bomb: đếm byte thực ghi khi giải nén từng khúc.
- Trang không nói gì về symlink trong `external_attr`; phải tự từ chối mục symlink (cách kiểm chưa chạy thử, chưa kiểm chứng).
- `testzip()` giải nén toàn bộ để kiểm CRC nên không chống được bomb. `is_dir()` chỉ dựa vào tên kết thúc bằng `/`.

Quy trình tối thiểu: duyệt `infolist()`; từ chối tên tuyệt đối, `..`, symlink; giới hạn số mục và tổng byte đếm thực; ghi vào thư mục tạm; rồi kiểm cấu trúc `cases/<tên>/…` và `src/`. Giá trị giới hạn là O3 (spec:624). Hash dùng `hashlib.sha256`.

Phía NestJS (multer `backend/package.json:44` ^2.1.1, MIT; [DOC] github.com/expressjs/multer và docs.nestjs.com/techniques/file-upload):
- `limits`: `fileSize`, `files`, `fields`, `fieldSize`, `fieldNameSize`, `parts`, `headerPairs` (mặc định 2000). `fileSize` mặc định Infinity nên phải đặt; vượt giới hạn thì lỗi `MulterError` code `LIMIT_FILE_SIZE`, Nest trả 413.
- `memoryStorage` đưa cả file vào RAM; `diskStorage` ghi ra đĩa, bỏ `destination` thì dùng thư mục tạm của OS.
- `FileInterceptor('file', { limits: { fileSize } })`; `ParseFilePipe` với `MaxFileSizeValidator` (chạy sau khi nhận đủ file) và `FileTypeValidator` (kiểm magic number, nhưng `mimetype`/`originalname` vẫn do client gửi).
- K3 (`initial.zip` và enum `format`, spec:175, 295) là sửa thiết kế, không phải việc của thư viện.

## 6. GridFS và PyMongo async (bổ sung M1 tech.md mục 6)

[SDK] pymongo 4.20.2: `from pymongo import AsyncMongoClient`; `from gridfs.asynchronous.grid_file import AsyncGridFSBucket`. Chữ ký thật:
- `AsyncGridFSBucket(db, bucket_name='fs', chunk_size_bytes=261120, write_concern=None, read_preference=None)`
- `upload_from_stream(filename, source, chunk_size_bytes=None, metadata=None, session=None) -> ObjectId`
- `open_download_stream(file_id, session=None) -> AsyncGridOut`
- `download_to_stream(file_id, destination, session=None)`; còn `open_upload_stream`, `find`, `delete`, `rename`.

Bucket mặc định `fs` nên role Atlas ở mục 2 phải khớp tên bucket thật. Trang pymongo.readthedocs.io (grid_file) chỉ mô tả `AsyncGridIn`/`AsyncGridOut` và khuyên dùng bucket; chữ ký trên lấy từ [SDK]. Phía backend, `@nestjs/mongoose` không có wrapper GridFS; dùng `mongoose.mongo.GridFSBucket` qua `connection.db` (chưa kiểm chứng trong repo).

## 7. Test: pytest marker, testcontainers, CI

- pytest `>=8,<9` ở `ai/pyproject.toml:12`; bản mới cài thử là 9.2.0 [SDK]. Nâng giới hạn là ngoài phạm vi M4, chỉ báo. Marker khai báo trong `[tool.pytest.ini_options]` (hiện có ở `:17`) rồi `pytest -m "not docker"` cho unit test (cơ chế chuẩn của pytest, chưa dẫn URL trong lần chạy này).
- testcontainers 4.15.0 [SDK]: `testcontainers.mongodb` deprecated, dùng `testcontainers.community.mongodb` (có `MongoDBAtlasLocalContainer`, `MongoDbContainer`, `MongoClient`); cảnh báo do chạy thật. Khớp M1 tech.md:174-175.
- Test thoát sandbox (spec:549) phải chạy docker-py thật, gắn marker `docker`; unit test dùng `Sandbox` giả (K1).
- Runner GitHub Ubuntu 24.04 có Docker 28.0.4, g++ 13.2.0 (apt) và GNU C++ 12.4/13.3/14.2; không liệt kê Valgrind ([DOC] runner-images Ubuntu2404-Readme). Trang nói nhãn `ubuntu-latest` sẽ dùng Ubuntu 26.04 vào 11/2026 nên hiện trỏ về đâu chưa xác nhận (chưa kiểm chứng); ghim `runs-on: ubuntu-24.04`.
- Phút Actions ([DOC] docs.github.com, trang "about billing for GitHub Actions"): repo public dùng runner chuẩn miễn phí và không trừ hạn mức; repo private Free plan có 12 USD compute/tháng. Repo này public nên không lo phút. Bật job CI Docker là O6.

## 8. Job tiến độ ở NestJS và frontend

- `@nestjs/throttler` 6.8.0, MIT, peer Nest ^7..^12 ([DOC] registry.npmjs.org/@nestjs/throttler/latest), chạy được với Nest 10 của repo. Chỉ thêm nếu cần rate limit; quota tự kiểm tra mỗi ngày (O3) là logic nghiệp vụ trên DB, không phải việc của throttler (đề xuất của tôi). Cú pháp `ThrottlerModule.forRoot` chưa đọc (chưa kiểm chứng).
- TanStack Query v5 `useQuery({ refetchInterval })` nhận `number | false | (query) => number | false | undefined`, mặc định `false`; `refetchIntervalInBackground` mặc định `false` ([DOC] tanstack.com/query/v5/docs/framework/react/reference/useQuery). Dạng hàm để dừng poll khi job xong:

```ts
useQuery({ queryKey: ['job', id], queryFn, refetchInterval: (q) =>
  FINAL.has(q.state.data?.status) ? false : 2000 })
```
`FINAL` là tập trạng thái cuối theo enum thật của spec. Poll 2 giây cho vài người dùng không chạm 100 ops/giây của M0 (mục 2).
- antd `Upload` ([DOC] ant.design/components/upload): `accept`, `beforeUpload` (trả `false` thì ngừng upload nhưng file vẫn hiện; `Upload.LIST_IGNORE` thì không hiện), `customRequest` (từ 5.27.0), `maxCount`, `fileList`, `onChange`, `multiple`. Trang hiển thị changelog v6.7.3, repo dùng ^6.0.0-alpha.3 (`frontend/package.json:22`) nên chưa chắc khớp (chưa kiểm chứng). `customRequest` cho phép gọi service axios của repo.

## 9. Phương án thay đã loại (tham chiếu)

- Judge0: CVE-2024-28185 (symlink trong thư mục sandbox, ghi file tuỳ ý, thực thi ngoài sandbox, CWE-61), CVE-2024-28189 (vượt bản vá qua `chown` trên symlink), CVE-2024-29021 (SSRF); sửa ở 1.13.1 ngày 2024-04-18; có ý kiến rằng lỗi gốc có thể còn đường khác (nguồn qua tóm tắt tìm kiếm từ nvd.nist.gov/vuln/detail/CVE-2024-28185, securityweek.com, thehackernews.com; chưa đọc trực tiếp; trang GHSA thử trả 404). Lý do loại giữ nguyên: bề mặt lớn, cần API riêng.
- Piston (MIT, [DOC] github.com/engineer-man/piston): dùng Isolate trong Docker, ví dụ `docker run` có `--privileged`, cần cgroup v2, API công cộng không còn miễn phí từ 2026-02-15. `--privileged` đi ngược "bỏ hết capability" (spec:476): loại.
- isolate ([DOC] github.com/ioi/isolate): cần namespaces/cgroups của Linux, build cần libcap, libseccomp, libsystemd; license trang không nêu (chưa kiểm chứng). Không chạy trên Docker Desktop Mac: loại.
- gVisor ([DOC] gvisor.dev/docs/user_guide/quick_start/docker/): `sudo runsc install`, restart Docker, `docker run --runtime=runsc`. Hướng dẫn cho host Linux; dùng được trên Docker Desktop Mac hay không chưa kiểm chứng. Chỉ nêu như hướng gia cố sau này nếu `runner` chuyển sang VM Linux riêng (O1); license chưa kiểm chứng.

## 10. Chỉ số cho bộ bài lỗi

Precision/recall theo loại lỗi (plan:121): `sklearn.metrics.precision_recall_fscore_support` (1.10.0, [DOC] scikit-learn.org/stable/modules/generated/sklearn.metrics.precision_recall_fscore_support.html):
- chữ ký `(y_true, y_pred, *, beta=1.0, labels=None, pos_label=1, average='warn', warn_for=..., sample_weight=None, zero_division='warn')`, trả `(precision, recall, fbeta, support)`; với `average=None` là mảng theo nhãn.
- Gotcha: truyền `average` tường minh (doc nói mặc định sẽ đổi sang `'binary'` ở 1.12); `zero_division=0.0` (hoặc `np.nan` từ 1.3) cho loại lỗi không có mẫu; cố định thứ tự bằng `labels=[...]`.

So sánh tự viết và sklearn: tự viết khoảng 10 dòng; sklearn kéo numpy/scipy trong khi `ai/pyproject.toml:9` chỉ có httpx. Khuyến nghị tự viết (đánh giá theo kích thước phụ thuộc, chưa đo), và có thể đối chiếu bằng sklearn trong test (dev-only). Tỉ lệ chương trình phá hoại bị chặn (plan:127) là phép chia. Weighted Cohen's kappa, bootstrap CI là [later: M5/M6], không kiểm ở đây.

## Câu hỏi mở cho M4 planner

1. Spike Docker thật cho LSan với `cap_drop=["ALL"]` (mục 3) quyết định ASan hay Valgrind; cần O1 cho phép chạy container (lần này không chạy docker).
2. Ghim digest cần chọn bản g++ theo O4, digest khác nhau theo kiến trúc (mục 1).
3. Tên bucket GridFS và collection `Job` thật để viết role Atlas (mục 2, 6).
4. Custom role trên M0 chưa kiểm trực tiếp; tạo thử ở O5.
5. `ai/pyproject.toml:9` chỉ có httpx; thêm `docker`, `tree-sitter`, `tree-sitter-cpp`, `pymongo`, `testcontainers` là thay đổi dependency của M4 (không làm ở đây).
