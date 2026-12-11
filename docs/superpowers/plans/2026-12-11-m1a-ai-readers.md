# M1a — Bộ đọc tài liệu và đề mẫu bốn định dạng — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bốn bộ đọc (PDF, DOCX, MD, TXT) cùng trả về danh sách đơn vị định vị, đề mẫu có đủ bốn bản, và phép đo độ phủ văn bản chạy trong CI.

**Architecture:** Gói mới `ai/pipelines/readers/` không biết gì về FastAPI hay MongoDB: nhận `bytes` và định dạng, trả `ReadResult`. MD và TXT dùng chung bộ tách theo tiêu đề; DOCX được đổi sang Markdown rồi đi qua cùng bộ tách; PDF tách theo trang. Thư viện cho PDF và DOCX chốt bằng spike có tiêu chí đo được (Task 4). Phép đo độ phủ nằm trong gói `evaluation`.

**Tech Stack:** Python ≥ 3.12, pypdf 7.3.1, python-docx 1.2.0, reportlab 5.1.3 (chỉ dev, để xuất fixture), pytest, ruff.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) mục 8 (bước 2), 8.1, 17 (hàng M1, tiêu chí thứ ba), 21; [ADR 007](../../adr/007-nhieu-dinh-dang-tai-lieu.md); [kế hoạch đánh giá](../../eval/plan.md) mục 4 "Nạp theo định dạng". Thứ tự và giao diện giữa các sub-plan: [chỉ mục M1](2026-12-11-m1-index.md).

## Global Constraints

- **Lane `ai`** (xem [chỉ mục M1](2026-12-11-m1-index.md)): chạy song song với lane `backend` và lane `frontend` trong cùng worktree của nhánh M1 (tạo từ `origin/main` đã chứa M0, chỉ mục "Bước 0"); trong lane chạy tuần tự M1a → M1b → M1c → M1d. Plan này chỉ tạo và sửa file dưới `ai/`. File dùng chung (`.gitignore` ở gốc, `deploy/`, `docs/`, `.github/`, `CLAUDE.md`, `.claude/`, file ở gốc repo) thuộc M1i; file plan trong `docs/superpowers/plans/` thuộc người điều phối, lane không sửa, tiến độ ghi ở ledger `.superpowers/sdd/<tên plan>/`. Không push, không đổi nhánh, không sửa `main`.
- **Review theo lane** (chỉ mục "Bước 0", mục 4): gói review tạo bằng pathspec `-- ai/` (`git log --oneline BASE..HEAD -- ai/`, `git diff --stat BASE..HEAD -- ai/`, `git diff -U10 BASE..HEAD -- ai/`); người review coi file ngoài `ai/` là ngoài phạm vi. Trước khi báo xong, implementer chạy `git status --porcelain -- ai/` và `git diff -- ai/`: không còn thay đổi chưa commit của task mình, và không có path ngoài `ai/` trong commit.
- TDD từng task: viết test, chạy thấy fail đúng lý do, rồi code. Test đi qua hàm công khai của gói; không giả lập thư viện đọc.
- Không in, không chép giá trị trong `env.txt`, `.env*`. Không tên người thật, MSSV, bài làm thật trong fixture; chỉ dùng đề mẫu tự viết `ai/evaluation/fixtures/sample-spec/spec.md` (M0 Task 3).
- **Commit** (luật chung của M1, [chỉ mục](2026-12-11-m1-index.md)): mỗi bước Commit chạy `git add -- <mọi path ở mục Files của task, kể cả file xoá> && git commit -m "<message conventional của bước>" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- <cùng danh sách path>`. Không `git add -A`, `git add .`, không commit cả index (ba lane dùng chung một index; `git commit -- <path>` chỉ ghi đúng các path đó). Gặp `index.lock: File exists` thì đợi 2 giây rồi chạy lại đúng lệnh đó, tối đa 10 lần; không bao giờ xoá `index.lock`.
- **Docker qua Colima** (`docker context show` phải in `colima`): không cài Docker Desktop; chỉ thao tác compose project `smartassign-dev` và `docker run --rm` dùng một lần; không dừng, xoá, khởi động lại container của project khác; `docker compose … down` không bao giờ kèm `-v`; không `colima stop|start|delete` (đổi VM là dừng mọi project).
- **Lane:** `ai/`, `backend/`, `frontend/` chạy song song, mỗi lane tuần tự bên trong; file dùng chung thuộc M1i; hợp đồng giữa lane chỉ nằm ở chỉ mục M1 (K1–K10, F1–F8), không lane nào tự đổi. Cổng `127.0.0.1:8100` thuộc lane `ai`; MongoDB test do người điều phối dựng một lần (chỉ mục "Bước 0"), lane chỉ kiểm `docker compose -f deploy/compose.dev.yml ps mongo` báo `healthy`, không `up`/`stop`/`restart`.
- Lệnh cần mạng (cài gói, kéo image): hỏi chủ repo trước lần đầu trong plan này.
- Văn bản tiếng Việt, định danh tiếng Anh.
- Dependency mới, ghim theo phiên bản đã kiểm chứng ([bản đồ công nghệ M1]; PyPI qua `pip index versions`, chạy 2026-12-11, https://pypi.org/simple/): runtime `pypdf[crypto]~=7.3.1` (BSD-3), `python-docx~=1.2.0` (MIT); dev `reportlab~=5.1.3` (BSD). Extra `crypto` kéo `cryptography` để mở PDF mã hoá AES (https://pypdf.readthedocs.io/en/stable/user/installation.html, đọc 2026-12-11, trang không ghi phiên bản; hành vi ở 7.3.1 (chưa kiểm chứng)); spike (Task 4) ghi giấy phép, phiên bản pip chọn và dung lượng cài của `cryptography`. Cả ba thêm một lần ở Task 3. Không thêm gì khác vào `ai/pyproject.toml`. Docling và MarkItDown chỉ cài trong venv tạm của spike, ngoài repo.
- Không dùng PyMuPDF: giấy phép AGPL-3.0 hoặc thương mại (https://pypi.org/project/PyMuPDF/, bản 2.2, theo nghiên cứu M1); repo public và chạy thành dịch vụ mạng (spec dòng 315).
- Verify: `cd ai && .venv/bin/ruff check . && .venv/bin/ruff format --check . && .venv/bin/pytest`.

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| A1 | Đơn vị không có tiêu đề mang `ref = b<n>`, `sectionPath = ()`, giao diện ghi "đoạn n". Tiền tố `f<n>` dành cho mục FAQ của M3; bộ đọc không bao giờ sinh `f` | Spec dòng 289 cần "đoạn n" nhưng dòng 291 chỉ định nghĩa `p`/`s`; tiền tố riêng giữ `ref` duy nhất và cho giao diện biết cách hiển thị. `f` giữ chỗ theo tổng quan M2–M6 L3 (spec dòng 214: ingestion nhận "một mục FAQ") |
| A14 | Số mục chuẩn hoá `section_no(section_path)`: số của tiêu đề có đánh số gần nhất tính từ cuối `sectionPath` (`"3.1. Nhiệm vụ 1: …"` → `"3.1"`), không có thì `None`. `sectionPath` vẫn là nhãn hiển thị; `sectionNo` là khoá để nối câu hỏi theo mục (M3 thống kê, M6 bảng nối, M1d D5) | Tổng quan L4/X12; spec dòng 372 (câu hỏi theo mục), 384 (`specSections`), 456 (bảng nối hai giai đoạn) cần khoá mục ổn định giữa các phiên bản đề, còn nhãn có thể đổi chữ |
| A2 | MD/TXT: tiêu đề ATX hoặc setext; nếu không có thì thử tiêu đề đánh số (`3.2. …`) theo luật kế tiếp; vẫn không có thì cắt khối đoạn ~1.500 ký tự + cảnh báo `no_headings` | TXT thật thường không có `#`; đề của trường đánh số mục |
| A3 | DOCX được đổi sang chuỗi Markdown (tiêu đề theo style, bảng thành bảng pipe, đoạn font đơn cách thành khối code) rồi đi qua bộ tách của A2 | Một bộ tách cho ba định dạng; spec dòng 291 "phần sau bộ đọc không biết định dạng gốc" |
| A4 | PDF: mỗi trang một đơn vị `p<n>`; `sectionPath` là chồng tiêu đề đánh số đang hiệu lực ở đầu trang (lấy tiêu đề đầu tiên trong trang nếu chưa có) | pypdf không trả cỡ chữ ổn định; đề của trường đánh số mục |
| A5 | Mã lỗi: `no_text_layer`, `encrypted`, `empty_document`, `parse_failed` (spec dòng 297) và thêm `limit_exceeded` (vượt số đơn vị, số ký tự, dung lượng giải nén DOCX, hoặc thời gian) | Spec dòng 297 đòi giới hạn nhưng không đặt mã cho việc vượt giới hạn |
| A6 | Cảnh báo là `{code, count}`: `no_headings`, `images_skipped`, `tables`, `empty_pages` | Spec dòng 297 nêu "số hình bị bỏ qua, số bảng" |
| A7 | Giới hạn mặc định (cấu hình được qua `ReaderLimits`, M1b đọc từ env): 500 đơn vị, 1.500.000 ký tự (PDF đếm dồn khi trích từng trang, vượt thì dừng ngay), DOCX giải nén ≤ 50 MiB và ≤ 2.000 entry, thời gian đọc 60 s, bộ nhớ tiến trình con 1.024 MiB (`RLIMIT_AS`, chỉ đặt trên Linux; `MemoryError` → `limit_exceeded`) | Đề 10–40 trang (eval plan RQ2); chặn zip bomb, Flate bomb và PDF hỏng làm treo hoặc cạn RAM của worker (compose giới hạn RAM container ở M1i) |
| A8 | PDF mã hoá: thử `decrypt("")`; mở được thì đọc tiếp; không mở được, hoặc `decrypt` ném bất kỳ lỗi nào (thuật toán lạ, thiếu `cryptography`) → `encrypted` | PDF chỉ đặt owner password vẫn mở được, kể cả AES-256 (cần extra `crypto`); spec nói "PDF đặt mật khẩu" |
| A9 | Đề mẫu xuất bằng script commit trong repo: PDF bằng reportlab + font DejaVu Sans (giấy phép cho phép sao chép và phân phối, https://dejavu-fonts.github.io/License.html; việc nhúng font vào PDF trang này không nói rõ, (chưa kiểm chứng)), DOCX bằng python-docx, TXT là Markdown bỏ cú pháp (tiêu đề không `#`, code thụt 4 dấu cách, bảng pipe giữ nguyên). Ba file sinh ra được commit cùng `exports.json` ghi mã băm của `spec.md` | Spec dòng 317, M0 dòng 30; CI không cần font; TXT không `#` kiểm luật A2 |
| A10 | Độ phủ đo không phụ thuộc định dạng: câu, bảng (chuỗi ô theo hàng) và khối code (thân khối) sau chuẩn hoá phải là chuỗi con của văn bản các đơn vị. Ngưỡng từng định dạng ghi ở `ai/tests/readers/coverage_thresholds.json`, đặt bởi spike = số đo trừ 0,02, làm tròn xuống 2 chữ số; MD và TXT là 1,0 | Eval plan dòng 94 "ngưỡng đặt sau spike"; PDF không giữ cú pháp bảng nhưng phải giữ nội dung |
| A11 | Spike chạy trên đề mẫu bốn bản vì **chưa có đề thật** (câu hỏi mở 2, spec dòng 613); khi có 3 đề PDF thật thì chạy lại spike theo `ai/data/README.md`, dữ liệu để trong `ai/data/private/` (bỏ qua bằng `ai/.gitignore`) | Spec dòng 622 đòi 3 đề thật |
| A13 | Kết quả spike nằm ở `ai/spikes/results/2026-12-11-reader-spike/` (lane `ai` không được ghi `docs/`); `docs/eval/runbook-m1.md` (M1i) dẫn tới đó | Luật lane: `docs/` thuộc M1i |
| A12 | Luật chọn của spike: mỗi định dạng chọn ứng viên qua hết tiêu chí cứng; ngang nhau thì chọn cái nhẹ hơn (dung lượng cài); mặc định dự kiến pypdf + python-docx. Nếu spike chọn Docling hoặc MarkItDown: dừng, báo người điều phối trước Task 5–6 (đổi dependency nặng) | Spec dòng 622 "nếu ngang nhau thì chọn cái nhẹ hơn" |

## Review Focus

1. Dòng `#include`, `#define`, `#ifndef` nằm trong khối code (đề mẫu có ở `ai/evaluation/fixtures/sample-spec/spec.md:236-266`) không được thành tiêu đề → test ở Task 1.
2. Danh sách đánh số trong thân mục (`1. Bỏ mọi dấu cách…` ở `spec.md:50-52`, thụt lề ở `spec.md:131-135`) không được thành mục của TXT/PDF, và tiêu đề thật ngay sau danh sách vẫn được nhận → test ở Task 1.
3. File Windows (CRLF, BOM UTF-8) và tài liệu không có tiêu đề nào → đọc đúng, ra khối `b<n>` kèm `no_headings`, không ra một đơn vị khổng lồ hay danh sách rỗng → test ở Task 1.
4. PDF đặt mật khẩu → `encrypted`; PDF chỉ có trang trắng → `no_text_layer`; vài trang trắng → cảnh báo `empty_pages`, job không hỏng → test ở Task 5.
5. DOCX là zip bomb, hoặc là zip không có `word/document.xml` → `limit_exceeded` / `parse_failed` trước khi python-docx mở; bộ đọc treo → `limit_exceeded` trong thời hạn và tiến trình con bị dừng → test ở Task 6, Task 7.

## Cấu trúc file

| Path | Trách nhiệm | Task |
|---|---|---|
| `ai/pipelines/__init__.py`, `ai/pipelines/readers/__init__.py` | Gói; export `read_document`, `read_document_isolated`, kiểu dữ liệu | 1, 7 |
| `ai/pipelines/readers/types.py` | `Unit`, `ReadWarning`, `ReadResult`, `ReaderError`, `ReaderLimits`, `FORMATS` | 1 |
| `ai/pipelines/readers/headings.py` | `NumberedHeadingDetector` (dùng chung TXT, PDF) | 1 |
| `ai/pipelines/readers/markdown.py` | `split_markdown` | 1 |
| `ai/evaluation/coverage.py` | `normalize_text`, `measure_coverage` | 2 |
| `ai/scripts/export_sample_spec.py` | Xuất PDF/DOCX/TXT từ `spec.md` | 3 |
| `ai/evaluation/fixtures/sample-spec/spec.{pdf,docx,txt}`, `exports.json` | Fixture đã sinh | 3 |
| `ai/spikes/reader_spike.py`, `ai/spikes/results/2026-12-11-reader-spike/{README.md,report.json}`, `ai/data/README.md`, `ai/.gitignore` | Spike và kết quả | 4 |
| `ai/pipelines/readers/pdf.py` | `read_pdf` | 5 |
| `ai/pipelines/readers/docx.py` | `docx_to_markdown`, `read_docx` | 6 |
| `ai/pipelines/readers/isolation.py` | `read_document_isolated` | 7 |
| `ai/tests/readers/*`, `ai/tests/evaluation/test_coverage.py` | Test | 1–7 |
| `ai/pyproject.toml` | Thêm `pipelines*` vào `packages.find.include` (Task 1); thêm cả ba dependency (Task 3) | 1, 3 |

---

### Task 1: Kiểu dữ liệu chung và bộ tách Markdown/TXT

**Files:**
- Create: `ai/pipelines/__init__.py`, `ai/pipelines/readers/__init__.py`, `ai/pipelines/readers/types.py`, `ai/pipelines/readers/headings.py`, `ai/pipelines/readers/markdown.py`, `ai/tests/readers/test_markdown.py`, `ai/tests/readers/test_headings.py`
- Modify: `ai/pyproject.toml` (`include = ["evaluation*", "pipelines*"]`)

**Interfaces:**
- Produces:
  - `FORMATS: tuple[str, ...] = ("pdf", "docx", "md", "txt")`
  - `@dataclass(frozen=True) class Unit: ref: str; page: int | None; section_path: tuple[str, ...]; text: str`
  - `@dataclass(frozen=True) class ReadWarning: code: str; count: int | None = None`
  - `@dataclass(frozen=True) class ReadResult: units: tuple[Unit, ...]; warnings: tuple[ReadWarning, ...]`
  - `class ReaderError(Exception): __init__(self, code: str, detail: str = "")`; thuộc tính `code`, `detail`; picklable (gọi `super().__init__(code, detail)`)
  - `@dataclass(frozen=True) class ReaderLimits: max_units: int = 500; max_chars: int = 1_500_000; docx_max_uncompressed_bytes: int = 52_428_800; docx_max_entries: int = 2000; timeout_s: float = 60.0; max_memory_mb: int | None = 1024`
  - `class NumberedHeadingDetector: feed(self, line: str) -> tuple[int, str] | None` — trả `(cấp, dòng tiêu đề đã strip)` hoặc `None`
  - `def section_no(section_path: Sequence[str]) -> str | None` (trong `headings.py`, A14) — duyệt từ phần tử cuối về đầu, trả nhóm số của phần tử đầu tiên khớp `^\s*(\d{1,2}(?:\.\d{1,2}){0,3})\.?\s` (cùng dạng số với ứng viên của `NumberedHeadingDetector`); M1b, M1c, M1d dùng
  - `def split_markdown(text: str, limits: ReaderLimits = ReaderLimits()) -> ReadResult`
  - `BLOCK_TARGET_CHARS = 1500`

**Luật `NumberedHeadingDetector`** (cần nêu vì test không tự quyết được):
- Ứng viên: khớp `^\s{0,3}(\d{1,2}(?:\.\d{1,2}){0,3})\.?\s+(\S.{1,118})$` và phần tiêu đề không kết thúc bằng `.`, `,`, `;`.
- Nhận khi số là kế tiếp hợp lệ của tiêu đề trước (`None` → chỉ `(1,)`; sâu hơn một cấp và bắt đầu từ 1; hoặc cùng cấp/nông hơn với số cuối tăng 1 và tiền tố khớp).
- Ứng viên bị loại mở một "dãy danh sách" với bộ đếm = số của nó; ứng viên kế tiếp có số = bộ đếm + 1 bị coi là mục danh sách. Dòng không trống, không thụt ≥ 2 dấu cách và không phải ứng viên thì xoá dãy danh sách.

**Luật `split_markdown`:** bỏ BOM, `\r\n` → `\n`; theo dõi khối rào (```` ``` ```` hoặc `~~~`, ≥ 3 ký tự, đóng bằng cùng ký tự và không ngắn hơn); tiêu đề chỉ tính ngoài khối rào. Có ATX/setext → mỗi tiêu đề mở một đơn vị (văn bản gồm cả dòng tiêu đề), phần trước tiêu đề đầu tiên là đơn vị `sectionPath = ()` nếu có chữ; `ref` là `s1…sN` theo thứ tự đọc. Không có → dùng `NumberedHeadingDetector` (≥ 2 tiêu đề mới dùng). Vẫn không có → gộp đoạn (ngăn bởi dòng trống ngoài khối rào) thành khối ≥ `BLOCK_TARGET_CHARS`, `ref` `b1…`, cảnh báo `no_headings`. Đếm bảng pipe (dòng tiêu đề + dòng phân cách `^\|?\s*:?-{3,}`) → `tables`; đếm `![…](…)` → `images_skipped` (chỉ thêm khi > 0). Toàn khoảng trắng → `ReaderError("empty_document")`; quá `max_chars` (kiểm trước) hoặc quá `max_units` → `ReaderError("limit_exceeded")`.

- [ ] **Step 1: Viết test**

```python
def test_atx_sections_keep_heading_stack(): ...
    # "# T\n\nmở đầu\n\n## 1. A\nx\n### 1.1. B\ny\n## 2. C\nz"
    # refs == ("s1","s2","s3","s4"); units[2].section_path == ("T","1. A","1.1. B")
    # units[0].section_path == ("T",) và text chứa "mở đầu"
def test_hash_lines_inside_fence_are_not_headings():
    # khối ```cpp chứa "#include <string>" và "# define X" → chỉ 1 đơn vị, text giữ nguyên khối
def test_setext_headings(): ...
def test_crlf_and_bom_are_normalized(): ...
def test_txt_without_hash_uses_numbered_headings():
    # "1. Giới thiệu\n...\n2. Nhiệm vụ\n...\n2.1. Nhiệm vụ 1\n..." → section_path cuối == ("2. Nhiệm vụ","2.1. Nhiệm vụ 1")
def test_numbered_list_items_are_not_headings():
    # trong mục "3.1. X": "1. Bỏ…", "2. Đổi…", "3. Kiểm tra…" rồi đoạn văn rồi "3.2. Y" → mục 3.2 được nhận, list không thành mục
def test_no_headings_gives_blocks_and_warning():
    # 4 đoạn 900 ký tự → refs ("b1","b2"), section_path == (), warnings chứa ReadWarning("no_headings")
def test_counts_tables_and_images(): ...  # ReadWarning("tables", 2), ReadWarning("images_skipped", 1)
def test_whitespace_only_is_empty_document(): ...  # ReaderError.code == "empty_document"
def test_limits(): ...  # max_units=2 với 3 mục → "limit_exceeded"; max_chars=10 → "limit_exceeded"
def test_sample_spec_md_sections():
    # spec.md của M0: mọi tiêu đề đánh số trong file (regex của M0 Task 3) xuất hiện đúng một lần
    # làm phần tử cuối của một section_path;
    # không phần tử nào của mọi section_path bắt đầu bằng "#" hay chứa "include <" hoặc "define "
    #   (dòng `#include <string>` ở spec.md:242 nằm trong khối rào);
    # "5.3. Thư viện được include" (spec.md:307, tiêu đề thật có chữ "include") là phần tử cuối
    #   của đúng một section_path
```

`test_headings.py`: bảng tham số cho luật kế tiếp (`(3,1)` → nhận `3.1.1`, `3.2`, `4`; loại `1`, `3.3`, `5`), dãy danh sách, tiêu đề kết thúc bằng dấu chấm bị loại. `test_section_no` (tham số): `("3. Nhiệm vụ", "3.1. Nhiệm vụ 1: Chuẩn hoá biển số xe")` → `"3.1"`; `("1. Chuẩn đầu ra",)` → `"1"`; `("3.1. X", "Ghi chú")` → `"3.1"`; `("T", "1. A", "1.1. B")` → `"1.1"`; `()` → `None`; `("Giới thiệu",)` → `None`; `("Bài 2. Mảng",)` → `None`.

- [ ] **Step 2: Chạy `cd ai && .venv/bin/pytest tests/readers -q` — Expected: FAIL (ImportError)**
- [ ] **Step 3: Viết `types.py`, `headings.py`, `markdown.py`; sửa `pyproject.toml`; `.venv/bin/pip install -e ".[dev]"`**
- [ ] **Step 4: Chạy lại — Expected: PASS; ruff sạch**
- [ ] **Step 5: Commit**: `git add -- ai/pipelines/__init__.py ai/pipelines/readers/__init__.py ai/pipelines/readers/types.py ai/pipelines/readers/headings.py ai/pipelines/readers/markdown.py ai/tests/readers/test_markdown.py ai/tests/readers/test_headings.py ai/pyproject.toml && git commit -m "feat(ai): add reader types and markdown/txt section splitter" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- ai/pipelines/__init__.py ai/pipelines/readers/__init__.py ai/pipelines/readers/types.py ai/pipelines/readers/headings.py ai/pipelines/readers/markdown.py ai/tests/readers/test_markdown.py ai/tests/readers/test_headings.py ai/pyproject.toml` — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần

### Task 2: Phép đo độ phủ văn bản

**Files:**
- Create: `ai/evaluation/coverage.py`, `ai/tests/evaluation/test_coverage.py`

**Interfaces:**
- Consumes: `Unit` (Task 1)
- Produces:
  - `def normalize_text(s: str) -> str` — NFC, bỏ ký tự `` ` * _ # | > ``, gộp khoảng trắng, `casefold()`
  - `def source_sentences(markdown: str) -> list[str]` — bỏ dòng rào và dòng phân cách bảng; tách theo `[.!?;:]` + khoảng trắng hoặc xuống dòng; giữ câu ≥ 3 từ
  - `@dataclass(frozen=True) class CoverageReport: sentences_total: int; sentences_found: int; tables_total: int; tables_kept: int; code_blocks_total: int; code_blocks_kept: int; missing: tuple[str, ...]` cùng property `sentence_recall`, `table_rate`, `code_rate` (tổng 0 → 1.0); `missing` tối đa 5 câu
  - `def measure_coverage(source_markdown: str, units: Sequence[Unit]) -> CoverageReport` — "tìm thấy" = chuỗi con của `normalize_text(" ".join(u.text for u in units))`; bảng giữ khi chuỗi các ô (theo hàng, nối bằng dấu cách, đã chuẩn hoá) là chuỗi con; khối code giữ khi thân khối chuẩn hoá là chuỗi con

- [ ] **Step 1: Viết test**: nguồn có 3 câu, 1 bảng 2×2, 1 khối code; đơn vị chứa đủ → mọi tỉ lệ 1.0; bỏ một câu → `sentences_found == 2`, câu đó trong `missing`; bảng bị đổi thứ tự ô → `tables_kept == 0`; khác khoảng trắng và hoa thường vẫn tìm thấy; bảng in thành dòng không có `|` vẫn được tính giữ
- [ ] **Step 2: Chạy — FAIL**
- [ ] **Step 3: Viết `coverage.py`**
- [ ] **Step 4: Chạy — PASS; ruff sạch**
- [ ] **Step 5: Commit**: `git add -- ai/evaluation/coverage.py ai/tests/evaluation/test_coverage.py && git commit -m "feat(ai): measure text coverage of reader output" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- ai/evaluation/coverage.py ai/tests/evaluation/test_coverage.py` — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần

### Task 3: Xuất đề mẫu ra PDF, DOCX, TXT

**Files:**
- Create: `ai/scripts/export_sample_spec.py`, `ai/evaluation/fixtures/sample-spec/spec.pdf`, `ai/evaluation/fixtures/sample-spec/spec.docx`, `ai/evaluation/fixtures/sample-spec/spec.txt`, `ai/evaluation/fixtures/sample-spec/exports.json`, `ai/tests/readers/test_sample_exports.py`
- Modify: `ai/pyproject.toml` (runtime `pypdf[crypto]~=7.3.1`, `python-docx~=1.2.0`; dev `reportlab~=5.1.3` — cả ba ở task này vì test của task này đã mở PDF và DOCX), `ai/evaluation/fixtures/sample-spec/README.md` (cách sinh lại và cách kiểm)

**Interfaces:**
- Produces (Task 4, 7, M1b Task 5, runbook ở M1i): bốn file cùng nội dung; `exports.json` = `{"sourceSha256": "<sha256 của spec.md>", "pdfPages": <int>, "font": "DejaVu Sans", "tools": {"reportlab": "5.1.3", "python-docx": "1.2.0"}}`
- CLI: `python ai/scripts/export_sample_spec.py --font <ttf> --mono-font <ttf> [--check]`
  - không `--check`: ghi bốn file và `exports.json` vào `ai/evaluation/fixtures/sample-spec/`
  - `--check`: không ghi gì vào thư mục fixture; sinh vào `tempfile.TemporaryDirectory()` rồi so với bản đã commit: `spec.txt` so sha256 từng byte; `spec.docx` so danh sách `(style.name, text)` của mọi đoạn và chữ của mọi ô bảng; `spec.pdf` so số trang và `page.extract_text()` từng trang; `exports.json` so `sourceSha256` và `pdfPages`. Khác → in tên file đầu tiên lệch và thoát mã 1; trùng → thoát 0. Không so sha của PDF/DOCX vì reportlab và python-docx ghi thời điểm tạo vào file (chưa kiểm chứng ở 5.1.3/1.2.0), nên byte đổi mỗi lần sinh

**Yêu cầu:** script có bộ phân tích khối Markdown riêng chỉ cho các cấu trúc có trong `spec.md` (tiêu đề ATX, đoạn, danh sách, bảng pipe, khối rào, `**`, `` ` ``); cú pháp lạ → thoát với lỗi nêu số dòng. PDF: tiêu đề in đậm cỡ lớn hơn trên dòng riêng, bảng in theo hàng (ô cách nhau bằng hai dấu cách), khối code dùng `--mono-font`, tự xuống trang. DOCX: `add_heading(text, level)` (tiêu đề `#` là level 0), danh sách theo style danh sách của template mặc định (kiểm tên style có trong `Document().styles` trước khi dùng — (chưa kiểm chứng)), bảng `add_table`, mỗi dòng code một đoạn với run font `Courier New`. TXT theo A9.

**Lệnh sinh** (chạy từ gốc worktree M1, vì `-v "$PWD":/w` gắn đúng thư mục hiện tại; Docker qua Colima, `--rm` nên không để lại container, không đụng container khác; cần mạng để kéo `python:3.12-slim` và cài gói, hỏi chủ repo trước):

```bash
docker context show   # phải in: colima
docker run --rm -v "$PWD":/w -w /w python:3.12-slim sh -c "apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core && pip install reportlab==5.1.3 python-docx==1.2.0 'pypdf[crypto]==7.3.1' && python ai/scripts/export_sample_spec.py --font /usr/share/fonts/truetype/dejavu/DejaVuSans.ttf --mono-font /usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf && python ai/scripts/export_sample_spec.py --check --font /usr/share/fonts/truetype/dejavu/DejaVuSans.ttf --mono-font /usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"
ls -l ai/evaluation/fixtures/sample-spec/   # bốn file mới, chủ sở hữu là user của máy
```

- [ ] **Step 1: Viết `test_sample_exports.py`**: `exports.json["sourceSha256"]` bằng sha256 hiện tại của `spec.md` (fail kèm thông báo "chạy lại export_sample_spec.py"); `spec.txt` không có dòng bắt đầu bằng `#` ngoài khối code và không có dòng rào; `spec.docx` mở được bằng `docx.Document` và có ít nhất một đoạn style bắt đầu bằng `Heading`; `spec.pdf` có `len(PdfReader(...).pages) == exports["pdfPages"]`
- [ ] **Step 2: Sửa `ai/pyproject.toml` (ba dependency trên), chạy `cd ai && .venv/bin/pip install -e ".[dev]"` (cần mạng, hỏi chủ repo), rồi `.venv/bin/pytest tests/readers/test_sample_exports.py -q` — Expected: FAIL vì file fixture chưa có (không phải `ImportError`)**
- [ ] **Step 3: Viết script; chạy khối "Lệnh sinh" ở trên (lần `--check` cuối phải thoát 0); đọc bằng mắt một trang PDF và DOCX để chắc dấu tiếng Việt hiện đúng; ghi cách sinh lại và cách kiểm vào README của đề mẫu**
- [ ] **Step 4: Chạy test — PASS; ruff sạch**
- [ ] **Step 5: Commit**: `git add -- ai/scripts/export_sample_spec.py ai/evaluation/fixtures/sample-spec/spec.pdf ai/evaluation/fixtures/sample-spec/spec.docx ai/evaluation/fixtures/sample-spec/spec.txt ai/evaluation/fixtures/sample-spec/exports.json ai/tests/readers/test_sample_exports.py ai/pyproject.toml ai/evaluation/fixtures/sample-spec/README.md && git commit -m "test(ai): export the sample spec to pdf, docx and txt" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- ai/scripts/export_sample_spec.py ai/evaluation/fixtures/sample-spec/spec.pdf ai/evaluation/fixtures/sample-spec/spec.docx ai/evaluation/fixtures/sample-spec/spec.txt ai/evaluation/fixtures/sample-spec/exports.json ai/tests/readers/test_sample_exports.py ai/pyproject.toml ai/evaluation/fixtures/sample-spec/README.md` — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần

### Task 4: Spike chọn thư viện đọc

**Files:**
- Create: `ai/spikes/reader_spike.py`, `ai/spikes/results/2026-12-11-reader-spike/README.md`, `ai/spikes/results/2026-12-11-reader-spike/report.json`, `ai/tests/readers/coverage_thresholds.json`, `ai/data/README.md`, `ai/.gitignore` (một dòng `data/private/`; venv của spike nằm ngoài repo nên không cần dòng nào khác)

**Interfaces:**
- Consumes: `split_markdown` (Task 1), `measure_coverage`, `normalize_text` (Task 2), fixture (Task 3)
- Produces (Task 5, 6, 7, M1b Task 5): `coverage_thresholds.json` = `{"<fmt>": {"sentence_recall": f, "table_rate": f, "code_rate": f}}` cho `md`, `txt`, `docx`, `pdf`; quyết định thư viện ghi trong README kết quả

**Ứng viên** (theo spec dòng 312-315): PDF — `pypdf[crypto]` (`page.extract_text()`), `docling` (2.158.0, MIT); DOCX — `python-docx` (duyệt `Document.iter_inner_content()`, có ở 1.2.0: https://python-docx.readthedocs.io/en/latest/api/document.html), `markitdown[docx]` (0.1.10, MIT), `docling`. Mỗi ứng viên một hàm thích ứng nhỏ trong `reader_spike.py` trả danh sách `Unit` (PDF theo trang; DOCX qua Markdown rồi `split_markdown`). Script tự thêm `ai/` vào `sys.path` để import `pipelines.readers.markdown` và `evaluation.coverage` (cả hai chỉ dùng thư viện chuẩn), nên venv của ứng viên chỉ cần gói ứng viên.

**Tiêu chí đo, mỗi (định dạng, ứng viên):** đúng số trang (PDF: số đơn vị = `exports.json["pdfPages"]` và mỗi đơn vị có `page`); tập tiêu đề đánh số trùng tập của `spec.md` (DOCX, sau `normalize_text`); `sentence_recall`, `table_rate`, `code_rate`; thời gian đọc (ms, trung vị 3 lần) và RSS cực đại (MB, `resource.getrusage(RUSAGE_SELF).ru_maxrss` trong tiến trình con riêng); dung lượng cài (`du -sk` site-packages của venv ứng viên trừ `du -sk` site-packages của `venv-empty`); giấy phép và phiên bản của gói ứng viên và mọi gói nó kéo theo (`importlib.metadata`, gồm `cryptography` của `pypdf[crypto]`). Tiêu chí cứng: số trang đúng, tập tiêu đề đúng, `sentence_recall ≥ 0.98`. Chọn theo A12.

- [ ] **Step 1: Viết `reader_spike.py`** (`python ai/spikes/reader_spike.py --candidates <tên,…> --fixtures ai/evaluation/fixtures/sample-spec --out ai/spikes/results/2026-12-11-reader-spike`; tên ứng viên: `pypdf`, `python-docx`, `docling`, `markitdown`); ứng viên thiếu thư viện thì ghi "không cài" thay vì lỗi; `report.json` đã có thì đọc rồi cập nhật đúng các ứng viên vừa chạy, giữ phần còn lại
- [ ] **Step 2: Tạo venv tạm ngoài repo và chạy spike** (cần mạng, hỏi chủ repo trước). Chạy từ gốc worktree M1, `S` là thư mục scratch của phiên (không nằm trong repo):

```bash
S=<thư mục scratch của phiên>
python3.12 -m venv "$S/venv-empty"
python3.12 -m venv "$S/venv-pypdf"      && "$S/venv-pypdf/bin/pip" install 'pypdf[crypto]==7.3.1'
python3.12 -m venv "$S/venv-docx"       && "$S/venv-docx/bin/pip" install python-docx==1.2.0
python3.12 -m venv "$S/venv-docling"    && "$S/venv-docling/bin/pip" install docling==2.158.0
python3.12 -m venv "$S/venv-markitdown" && "$S/venv-markitdown/bin/pip" install 'markitdown[docx]==0.1.10'
for c in pypdf:venv-pypdf python-docx:venv-docx docling:venv-docling markitdown:venv-markitdown; do
  "$S/${c#*:}/bin/python" ai/spikes/reader_spike.py --candidates "${c%%:*}" --site-packages-baseline "$S/venv-empty" \
    --fixtures ai/evaluation/fixtures/sample-spec --out ai/spikes/results/2026-12-11-reader-spike
done
```

  Ghi `report.json`; venv trong `$S` không bao giờ vào repo.
- [ ] **Step 3: Viết README kết quả**: bảng số đo, lựa chọn cho PDF và DOCX kèm lý do theo A12, ghi rõ "chưa có đề thật; chạy lại theo `ai/data/README.md` khi có"; ghi `coverage_thresholds.json` theo A10 cho thư viện đã chọn
- [ ] **Step 4: Viết `ai/data/README.md` và `ai/.gitignore`**: đề thật để ở `ai/data/private/` (git bỏ qua), file kê khai `ai/data/manifest.json` (tên file, sha256, nguồn) mới được commit; lệnh chạy lại spike với `--fixtures ai/data/private/<đề>`. Kiểm: `git check-ignore ai/data/private/x.pdf` in ra đường dẫn
- [ ] **Step 5: Nếu lựa chọn khác pypdf + python-docx: dừng, báo người điều phối (A12). Nếu đúng như dự kiến: Commit**: `git add -- ai/spikes/reader_spike.py ai/spikes/results/2026-12-11-reader-spike/README.md ai/spikes/results/2026-12-11-reader-spike/report.json ai/tests/readers/coverage_thresholds.json ai/data/README.md ai/.gitignore && git commit -m "docs(eval): record the reader library spike and coverage thresholds" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- ai/spikes/reader_spike.py ai/spikes/results/2026-12-11-reader-spike/README.md ai/spikes/results/2026-12-11-reader-spike/report.json ai/tests/readers/coverage_thresholds.json ai/data/README.md ai/.gitignore` — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần

### Task 5: Bộ đọc PDF

**Files:**
- Create: `ai/pipelines/readers/pdf.py`, `ai/tests/readers/test_pdf.py`, `ai/tests/readers/builders.py`

**Interfaces:**
- Consumes: `NumberedHeadingDetector`, kiểu (Task 1); `pypdf[crypto]` đã cài ở Task 3
- Produces: `def read_pdf(data: bytes, limits: ReaderLimits) -> ReadResult`; `builders.py`: `make_pdf(pages: list[list[str]], *, user_password: str | None = None, owner_password: str | None = None, algorithm: str = "AES-256") -> bytes` (reportlab vẽ trang, font Helvetica, chữ ASCII; có mật khẩu thì mã hoá bằng `pypdf.PdfWriter.encrypt(user_password=…, owner_password=…, algorithm=…)` — https://pypdf.readthedocs.io/en/stable/user/encryption-decryption.html, tên tham số ở 7.3.1 (chưa kiểm chứng), test của builder kiểm `PdfReader(...).is_encrypted`), `make_flate_bomb_pdf(decompressed_bytes: int) -> bytes` (một trang, content stream nén Flate của chuỗi `BT /F1 12 Tf (a) Tj ET\n` lặp tới cỡ đã cho), `make_docx(blocks: list[tuple[str, str]]) -> bytes` (`("h1"|"h2"|"p"|"code"|"table", text)`; dùng ở Task 6)

**Luật:** `PdfReader(BytesIO(data))` lỗi → `parse_failed`; mã hoá theo A8 (mọi ngoại lệ của `decrypt` → `encrypted`); số trang > `max_units` → `limit_exceeded`; văn bản từng trang bỏ khoảng trắng cuối dòng; cộng dồn số ký tự sau mỗi trang, vượt `max_chars` → `limit_exceeded` ngay, không trích trang kế tiếp; dòng được `NumberedHeadingDetector` nhận thì đổi thành tiêu đề ATX (`#` × cấp) trong `text`; trang rỗng → đếm `empty_pages`; mọi trang rỗng → `no_text_layer`; hình đếm bằng `len(page.images)` bọc `try` (duyệt `page.images` có thể ném lỗi ở ảnh hỏng: https://pypdf.readthedocs.io/en/stable/user/extract-images.html) → `images_skipped`.

- [ ] **Step 1: Viết test**: 3 trang → `refs == ("p1","p2","p3")`, `page == 1..3`; trang 2 mở đầu bằng "2.1. Nhập liệu" → `section_path` của p2 kết thúc bằng "2.1. Nhập liệu", p3 kế thừa; `make_pdf(..., user_password="pw")` (AES-256) → `encrypted`; `make_pdf(..., owner_password="owner")` với AES-256 và không user password → đọc được, đúng 3 đơn vị; cùng như vậy với `algorithm="RC4-128"` → đọc được; mọi trang rỗng → `no_text_layer`; một trang rỗng → `ReadWarning("empty_pages", 1)`; bytes rác → `parse_failed`; `max_units=2` với 3 trang → `limit_exceeded`; 3 trang mỗi trang 40 ký tự với `max_chars=50` → `limit_exceeded`; `spec.pdf` mẫu → số đơn vị = `exports.json["pdfPages"]`
- [ ] **Step 2: Chạy — FAIL**
- [ ] **Step 3: Viết `pdf.py`, `builders.py`**
- [ ] **Step 4: Chạy — PASS**
- [ ] **Step 5: Commit**: `git add -- ai/pipelines/readers/pdf.py ai/tests/readers/test_pdf.py ai/tests/readers/builders.py && git commit -m "feat(ai): add the pdf reader" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- ai/pipelines/readers/pdf.py ai/tests/readers/test_pdf.py ai/tests/readers/builders.py` — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần

### Task 6: Bộ đọc DOCX

**Files:**
- Create: `ai/pipelines/readers/docx.py`, `ai/tests/readers/test_docx.py`

**Interfaces:**
- Consumes: `split_markdown`, `make_docx` (Task 1, 5); `python-docx` đã cài ở Task 3
- Produces: `def docx_to_markdown(data: bytes, limits: ReaderLimits) -> tuple[str, list[ReadWarning]]`; `def read_docx(data: bytes, limits: ReaderLimits) -> ReadResult` (= `split_markdown` trên kết quả, gộp cảnh báo)

**Luật:** trước python-docx: `zipfile.ZipFile` lỗi → `parse_failed`; thiếu `word/document.xml` → `parse_failed`; tổng `file_size` > `docx_max_uncompressed_bytes` hoặc số entry > `docx_max_entries` → `limit_exceeded`. Duyệt `Document.iter_inner_content()`: đoạn có style `Title` hoặc `Heading N` (so `style.name`, rồi `style.style_id` dạng `HeadingN` cho bản Word bản địa hoá — (chưa kiểm chứng), test bằng file tự tạo) → `#` × cấp; đoạn mà mọi run có chữ dùng font thuộc `{"Courier New","Consolas","Courier","Menlo","Monaco","Cascadia Code","Source Code Pro"}` hoặc style chứa "Code" → gom các đoạn liền nhau thành một khối rào; bảng → bảng pipe (`|` trong ô thoát thành `\|`, xuống dòng trong ô thành dấu cách); đếm hình (phần tử `w:drawing`, `w:pict` trong XML của đoạn) → `images_skipped`.

- [ ] **Step 1: Viết test**: DOCX có Heading 1/2, đoạn, bảng 2×3, ba dòng code Courier New → Markdown chứa `# `, `## `, một bảng pipe đúng 2 hàng dữ liệu, một khối rào ba dòng; `read_docx` cho `section_path` đúng; DOCX chỉ in đậm, không style tiêu đề → `no_headings`; zip thiếu `word/document.xml` → `parse_failed`; zip có entry khai báo 60 MiB → `limit_exceeded` (tạo bằng `zipfile` với dữ liệu nén cao, không cần ghi 60 MiB ra đĩa thật nếu dùng `ZIP_DEFLATED` trên chuỗi lặp); `spec.docx` mẫu → tập tiêu đề đánh số trùng `spec.md`
- [ ] **Step 2: Chạy — FAIL**
- [ ] **Step 3: Viết `docx.py`**
- [ ] **Step 4: Chạy — PASS**
- [ ] **Step 5: Commit**: `git add -- ai/pipelines/readers/docx.py ai/tests/readers/test_docx.py && git commit -m "feat(ai): add the docx reader" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- ai/pipelines/readers/docx.py ai/tests/readers/test_docx.py` — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần

### Task 7: `read_document`, cách ly thời gian và độ phủ trong CI

**Files:**
- Create: `ai/pipelines/readers/isolation.py`, `ai/tests/readers/test_read_document.py`, `ai/tests/readers/slow_reader.py`, `ai/tests/readers/test_sample_coverage.py`
- Modify: `ai/pipelines/readers/__init__.py`, `ai/README.md` (mục "Bộ đọc tài liệu"), `ai/tests/readers/coverage_thresholds.json` (chỉ khi bước đo lại ở Step 4 đổi số), `ai/spikes/results/2026-12-11-reader-spike/README.md` (ghi số đo lại)

**Interfaces:**
- Consumes: Task 1–6
- Produces (M1b):
  - `def read_document(fmt: str, data: bytes, limits: ReaderLimits = ReaderLimits()) -> ReadResult` — `md`/`txt`: `data.decode("utf-8-sig")` (lỗi → `parse_failed`) rồi `split_markdown`; `pdf` → `read_pdf`; `docx` → `read_docx`; định dạng khác → `ValueError` (lỗi lập trình, NestJS đã kiểm)
  - `def read_document_isolated(fmt: str, data: bytes, limits: ReaderLimits, *, target: Callable[[str, bytes, ReaderLimits], ReadResult] = read_document) -> ReadResult` — chạy `target` trong tiến trình con (`multiprocessing.get_context("spawn")`, trả kết quả qua `Pipe`). Trong con, trước khi gọi `target`: trên Linux và `limits.max_memory_mb` khác `None` thì `resource.setrlimit(resource.RLIMIT_AS, (n, n))` với `n = max_memory_mb * 1024 * 1024` (macOS không áp `RLIMIT_AS` ổn định nên bỏ qua (chưa kiểm chứng); compose giới hạn RAM container ở M1i). Kết quả trả về cha:
    - quá `limits.timeout_s` → `terminate()`, `join()`, ném `ReaderError("limit_exceeded", "timeout")`
    - con bắt `MemoryError` → `ReaderError("limit_exceeded", "memory")`
    - con bắt `ReaderError` → ném lại nguyên mã
    - con bắt mọi ngoại lệ khác → `ReaderError("parse_failed", type(err).__name__)` (không kèm chuỗi lỗi, có thể chứa chữ của đề); M1b coi `parse_failed` là lỗi vĩnh viễn, không thử lại
    - con chết bất thường (không gửi gì qua `Pipe`) → `ReaderError("parse_failed", "reader crashed")`
- `ai/tests/readers/slow_reader.py` (hàm cấp module để `spawn` import được, cùng chữ ký `target`): `sleep_forever(fmt, data, limits)` (ngủ 3.600 s), `raise_encrypted(fmt, data, limits)` (ném `ReaderError("encrypted")`), `raise_runtime_error(fmt, data, limits)` (ném `RuntimeError("boom")`), `allocate_huge(fmt, data, limits)` (cấp `bytearray(4 * 1024**3)`)

- [ ] **Step 1: Viết test**: `read_document("md", …)` = `split_markdown`; `"exe"` → `ValueError`; bytes không phải UTF-8 với `txt` → `parse_failed`; `target=slow_reader.sleep_forever` với `timeout_s=1` → `limit_exceeded` trong < 3 s và `multiprocessing.active_children() == []`; `target=slow_reader.raise_encrypted` → cha nhận `encrypted`; `target=slow_reader.raise_runtime_error` → `parse_failed`, `detail == "RuntimeError"`; `target=slow_reader.allocate_huge` với `max_memory_mb=256` → `limit_exceeded` (`pytest.mark.skipif(sys.platform != "linux")`, CI chạy Linux); `read_document_isolated("pdf", make_flate_bomb_pdf(200 * 1024**2), ReaderLimits(timeout_s=5, max_memory_mb=512))` → `limit_exceeded` (do thời gian, bộ nhớ hoặc `max_chars`, test chỉ assert mã) trong < 8 s và không còn tiến trình con. `test_sample_coverage.py` (parametrize bốn định dạng): đọc fixture bằng `read_document`, `measure_coverage(spec.md, units)` ≥ ngưỡng trong `coverage_thresholds.json`, thông báo fail in cả số đo và ngưỡng; TXT và DOCX: tập tiêu đề đánh số trùng `spec.md`
- [ ] **Step 2: Chạy — FAIL**
- [ ] **Step 3: Viết `isolation.py`, `read_document`, `slow_reader.py`; README**
- [ ] **Step 4: Đo lại ngưỡng bằng bộ đọc thật** (Task 4 đo bằng hàm thích ứng của spike, không phải `pdf.py`/`docx.py`): `cd ai && .venv/bin/pytest tests/readers/test_sample_coverage.py -q -s` in số đo từng định dạng. Số đo < ngưỡng → dừng, báo người điều phối (không hạ ngưỡng để test qua). Số đo − 0,02 làm tròn xuống 2 chữ số lớn hơn ngưỡng hiện có → ghi số mới vào `coverage_thresholds.json` theo A10 và thêm một dòng "đo lại bằng bộ đọc thật ở M1a Task 7" vào README kết quả spike; bằng nhau thì không sửa hai file đó
- [ ] **Step 5: `.venv/bin/pytest -q` (toàn bộ `ai/`) — PASS; ruff sạch**
- [ ] **Step 6: Commit**: `git add -- ai/pipelines/readers/isolation.py ai/tests/readers/test_read_document.py ai/tests/readers/slow_reader.py ai/tests/readers/test_sample_coverage.py ai/pipelines/readers/__init__.py ai/README.md ai/tests/readers/coverage_thresholds.json ai/spikes/results/2026-12-11-reader-spike/README.md && git commit -m "feat(ai): dispatch readers by format with isolated time and memory limits" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- ai/pipelines/readers/isolation.py ai/tests/readers/test_read_document.py ai/tests/readers/slow_reader.py ai/tests/readers/test_sample_coverage.py ai/pipelines/readers/__init__.py ai/README.md ai/tests/readers/coverage_thresholds.json ai/spikes/results/2026-12-11-reader-spike/README.md` (path không đổi thì git bỏ qua) — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần

---

## Self-review

- Spec 8.1: bốn định dạng (Task 1, 5, 6, 7); `ref`/`page`/`sectionPath`/`text` Markdown (Task 1); không tiêu đề → "đoạn n" + `no_headings` (Task 1, A1); mã lỗi và cảnh báo (A5, A6); giới hạn thời gian, số đơn vị, giải nén DOCX (A7, Task 6, 7); spike (Task 4); đề mẫu bốn bản (Task 3). Không OCR, không PPTX/XLSX/HTML (không có task nào thêm).
- Tiêu chí M1 thứ ba (spec dòng 546): `test_sample_coverage.py` kiểm bộ đọc với ngưỡng do spike đặt; phép đo chính thức đi qua job nạp và `KbPage` (spec dòng 539, eval plan dòng 94) là `test_ingests_sample_spec_in_every_format` của M1b Task 5, dùng fixture (Task 3) và `coverage_thresholds.json` (Task 4) của plan này.
- Ngoài phạm vi plan này: lưu `KbPage` và job (M1b), hiển thị cảnh báo (M1g), CI chạy test độ phủ (M1i, job `ai` đã chạy `pytest`).
- Luật lane: không file nào ngoài `ai/` (A13 dời kết quả spike vào `ai/spikes/results/`, `ai/.gitignore` thay cho `.gitignore` gốc).
