# Spike lane ai-docs — bộ đọc tài liệu và fixture (M1a, M1b, M1i)

Chạy ngày 2026-12-11, offline (trừ tải gói từ PyPI/npm và đọc trang giấy phép/gói Debian). Script và file sinh ra nằm ở `<scratch>/spikes/ai-docs/` (`scripts/*.py`, `out-*.txt`).

## Phiên bản đã dùng

- Python **3.14.7** (`/opt/homebrew/bin/python3.14`). Máy không có `python3.12` hay `uv`; CI ghim 3.12. Đã kiểm wheel cho cp312 Linux tồn tại: `pypdf-7.3.1-py3-none-any`, `python_docx-1.2.0-py3-none-any`, `reportlab-5.1.3-py3-none-any`, `lxml-6.2.1-cp312-manylinux2014_x86_64`, `pillow-13.0.0-cp312-manylinux_2_28_x86_64`, `cryptography-51.0.1-cp311-abi3-manylinux2014_x86_64` (`pip download --python-version 3.12 --platform manylinux…`).
- Đúng bản plan ghim: **pypdf 7.3.1**, **python-docx 1.2.0**, **reportlab 5.1.3**. Kéo theo: lxml 6.2.1, pillow 13.0.0 (reportlab 5.1.3 đòi `pillow>=13.0.0`), charset-normalizer 3.5.3, typing_extensions 4.16.0.
- Phụ trợ đo: fonttools 4.69.1; venv thứ hai `venv-crypto` có thêm **cryptography 51.0.1** để sinh PDF AES.
- Font: DejaVu **2.35** (lấy từ wheel `matplotlib-3.11.2` trên PyPI, `mpl-data/fonts/ttf/`) và DejaVu **2.37** (gói npm `dejavu-fonts-ttf@2.37.3`, cùng bản font với gói Debian trixie `fonts-dejavu-core 2.37-8`).
- Google Chrome 158.0.8127.108 headless (đã cài sẵn trên máy) làm proxy cho Chromium/Skia.
- Không dùng MongoDB, không dùng Docker (lane này không cần; luật spike chỉ cho phép compose `smartassign-dev`, nên lệnh `docker run --rm python:3.12-slim …` của plan không được chạy).

PyPI tại thời điểm chạy (`pip index versions`): pypdf 7.3.1, python-docx 1.2.0, reportlab 5.1.3, fpdf2 2.9.0, PyMuPDF 2.2, docling 2.158.0, markitdown 0.1.10 đều là bản mới nhất.

---

## PDF

### P1. Phiên bản và giấy phép của dependency — ĐÚNG
- Plan: m1a dòng 9 (Tech Stack), dòng 23 (Global Constraints): pypdf 7.3.1 BSD-3, python-docx 1.2.0 MIT, reportlab 5.1.3 BSD.
- Chạy: `pip index versions <pkg>`; đọc `*.dist-info/METADATA`.
- Kết quả: pypdf `License-Expression: BSD-3-Clause`, `Requires-Python: >=3.10`; python-docx `License: MIT`, `Requires-Python: >=3.9`, deps `lxml>=3.1.0`, `typing_extensions>=4.9.0`; reportlab `License: BSD license`, `Requires-Python: >=3.10,<4`, deps `pillow>=13.0.0`, `charset-normalizer`.

### P2. Không dùng PyMuPDF vì AGPL — ĐÚNG (phần dữ kiện)
- Plan: m1a dòng 24.
- Chạy: `curl -s https://pypi.org/pypi/PyMuPDF/2.2/json` → `info.license`.
- Kết quả: `"Dual Licensed - GNU AFFERO GPL 3.0 or Artifex Commercial License"`, `requires_python >=3.11`, bản mới nhất 2.2. Phần suy luận pháp lý (repo public + dịch vụ mạng) không kiểm bằng code được.

### P3. PDF mã hoá: `decrypt("")` mở được thì đọc tiếp, không thì `encrypted` — SAI với dependency đang ghim
- Plan: m1a A8 (dòng 39), Task 5 "Luật" (dòng 198), Global Constraints dòng 23 ("Không thêm gì khác").
- Chạy (`scripts/aes_make.py` với venv có cryptography sinh file; `scripts/aes_read.py` đọc bằng venv chỉ có pypdf):
  ```python
  r = PdfReader(f); res = r.decrypt(""); t = r.pages[0].extract_text() if res else None
  ```
- Kết quả, chỉ có pypdf 7.3.1:
  - RC4-128 owner-only → `decrypt('')=USER_PASSWORD`, đọc được chữ; RC4-128 user pw → `NOT_DECRYPTED`.
  - AES-128 owner-only → `pypdf.errors.DependencyError: 'cryptography>=3.1 is required for AES algorithm'` **ở `extract_text`**.
  - AES-256 owner-only và AES-256 user pw → `DependencyError` **ngay ở `PdfReader(...)`**.
  - `DependencyError` kế thừa `Exception`, **không** phải `PyPdfError` (`pypdf/errors.py:12`, `:19`); nguồn ném: `pypdf/_crypt_providers/_fallback.py:69-77` (`CryptAES`).
  - Có `cryptography 51.0.1`: cả 6 file đúng như A8 (owner-only đọc được, user pw → `NOT_DECRYPTED`).
- Hệ quả: PDF chỉ khoá sửa/in xuất từ Word/Acrobat thường dùng AES → với pin hiện tại sẽ ra `DependencyError`, không phải `encrypted` hay đọc được; nếu code chỉ bắt `PyPdfError` thì lỗi lọt sang nhánh "lỗi khác" của M1b (`internal_error`, `retryable=True`, thử lại 3 lần).
- Cách đúng: ghim runtime `pypdf[crypto]~=7.3.1` (extra `crypto` = `cryptography>=43`, theo METADATA của pypdf 7.3.1), và vẫn bắt `DependencyError` → `encrypted` để phòng.
- Thêm (đã chạy, `scripts/pdf_spike.py` mục 5): `PdfReader` **tự thử mật khẩu rỗng** khi file mã hoá (`pypdf/_reader.py:173-174`, `:215-223`), nên file owner-only đã đọc được mà không cần gọi `decrypt`; `is_encrypted` vẫn `True`. Với file user-password, `len(reader.pages)` ném `FileNotDecryptedError` trước khi giải mã → phải kiểm mã hoá **trước** khi đếm trang (thứ tự trong plan đúng). `decrypt` trả `PasswordType` (`IntEnum`, `pypdf/_encryption.py:795-798`), `NOT_DECRYPTED == 0` nên `bool(res)` dùng được.

### P4. `PdfReader(BytesIO(data))` lỗi → `parse_failed` — ĐÚNG (kèm lưu ý)
- Plan: m1a Task 5 "Luật" (dòng 198), test "bytes rác → `parse_failed`" (dòng 200); M1b dòng 213.
- Chạy: `PdfReader(io.BytesIO(blob))` với 4 loại đầu vào (`pdf_spike.py` mục 6).
- Kết quả: rác → `PdfStreamError('Stream has ended unexpectedly')`; `b""` → `EmptyFileError('Cannot read an empty file')`; chỉ header `%PDF-1.4` → `PdfStreamError`; PDF cắt đôi → `PdfStreamError`. Tất cả là `PyPdfError`.
- Lưu ý: pypdf ghi cảnh báo qua `logging` kèm byte đầu file (`invalid pdf header: b'hello'`). Luật M1b "log không chứa nội dung file" → đặt `logging.getLogger("pypdf").setLevel(logging.ERROR)` trong worker. Bắt thêm `DependencyError` (P3).

### P5. Trang rỗng → `empty_pages`; mọi trang rỗng → `no_text_layer` — ĐÚNG
- Plan: m1a Task 5 "Luật" (dòng 198), Review Focus 4 (dòng 51).
- Chạy: PDF reportlab 4 trang (chữ / trắng / chỉ ảnh / chữ + ảnh), `p.extract_text()` và `not t.strip()`.
- Kết quả: trang trắng và trang chỉ có ảnh đều trả `''`; trang có chữ trả chữ (trang 4 có `'\n'` cuối, plan đã bỏ khoảng trắng cuối dòng).

### P6. Đếm hình bằng `len(page.images)` bọc `try` — ĐÚNG
- Plan: m1a Task 5 "Luật" (dòng 198).
- Chạy: `len(p.images)` trên 4 trang trên.
- Kết quả: `0, 0, 1, 1`; kiểu `VirtualListImages`. `__len__` gọi `_get_ids_image` (`pypdf/_page.py:515-516`), hàm này phân tích content stream để tìm ảnh inline (`_page.py:683-684`) nên có thể ném lỗi với file hỏng → bọc `try` là đúng. Không giải mã ảnh.

### P7. Số trang `p<n>`, `page = 1..n` — ĐÚNG
- Plan: m1a A4 (dòng 35), Task 5 Step 1 (dòng 200).
- Chạy: `for i, p in enumerate(r.pages)`, in `p.page_number`, `r.get_page_number(p)`, `r.page_labels`.
- Kết quả: `page_number` và `get_page_number` **bắt đầu từ 0** → dùng `i + 1`. `page_labels` = `['1','2','3','4']` ở file này; với đề thật có thể là số La Mã, plan dùng số trang vật lý là nhất quán.

### P8. Builder `make_pdf` dùng Helvetica, chữ ASCII, mà test dùng "2.1. Nhập liệu" — SAI
- Plan: m1a Task 5 Interfaces (dòng 196) và Step 1 (dòng 200).
- Chạy: `c.setFont("Helvetica", 11); c.drawString(50, 800, "2.1. Nhập liệu")` → pypdf.
- Kết quả: `'2.1. Nh■p li■u'`. `section_path` của p2 sẽ không kết thúc bằng `"2.1. Nhập liệu"` → test fail vì builder, không vì bộ đọc.
- Cách đúng: trong test PDF dựng bằng Helvetica chỉ dùng ASCII (`"2.1. Nhap lieu"`); nếu cần tiếng Việt thì đọc fixture `spec.pdf` đã commit. (Lưu ý thêm: theo luật `NumberedHeadingDetector` ở dòng 95, tiêu đề đầu tiên phải là `1`, nên trang 1 của test cần có `1. …` và `2. …` trước `2.1. …`.)

### P9. `make_pdf(..., password="pw")` → `encrypted` — ĐÚNG
- Plan: m1a Task 5 Step 1 (dòng 200); tech.md dòng 192.
- Chạy: `c = canvas.Canvas(buf); c.setEncrypt("pw")` (`reportlab/pdfgen/canvas.py:374`).
- Kết quả: `/V 2 /R 3 /Length 128` (RC4-128), `is_encrypted=True`, `decrypt("")` → `NOT_DECRYPTED`, chạy được không cần cryptography. Owner-only: `StandardEncryption("", ownerPassword="owner", canPrint=0, canCopy=0)` → đọc được không cần gọi `decrypt`.

### P10. Tiêu đề đánh số nhận theo từng dòng của pypdf — ĐÚNG (trên 2 nguồn sinh PDF)
- Plan: m1a A4 (dòng 35), Task 5 "Luật" (dòng 198).
- Chạy: `scripts/fixture_roundtrip.py` (spec.md → reportlab + DejaVu → pypdf) và `scripts/md_to_html.py` + Chrome `--print-to-pdf` → `scripts/measure_pdf.py`.
- Kết quả: cả 25/25 tiêu đề `##`–`####` của `spec.md` xuất hiện nguyên một dòng riêng trong `extract_text()` ở cả PDF reportlab (8 trang) lẫn PDF Skia/Chrome (9 trang). Đề thật xuất từ Word: KHÔNG KIỂM ĐƯỢC (chưa có file).

### P11. Văn bản pypdf đưa thẳng vào bộ phát hiện tiêu đề và `text` (giả định ngầm: chữ ở dạng NFC) — SAI
- Plan: m1a Task 5 "Luật" (dòng 198) không có bước chuẩn hoá Unicode; M1c C5 và test `section_path` so chuỗi.
- Chạy: `measure_pdf.py` trên PDF Chrome của `spec.md`; tìm dòng `ln != unicodedata.normalize("NFC", ln)`.
- Kết quả: PDF reportlab ra NFC; PDF Skia/Chrome có **11/313 dòng không NFC**, ví dụ `'đồng'` ra `ô` + `U+0300` (font monospace thay thế không có ký tự dựng sẵn). Độ phủ vẫn 362/362 chỉ vì `normalize_text` của Task 2 có NFC.
- Cách đúng: `text = unicodedata.normalize("NFC", page.extract_text())` trong `read_pdf` (và làm luôn cho DOCX/MD/TXT) trước khi tách dòng, nhận tiêu đề và lưu `KbPage.text`.

### P12. PDF trắng do Chromium `page.pdf()` không có lớp chữ — ĐÚNG (qua proxy)
- Plan: m1i dòng 118 (`(chưa kiểm chứng)`).
- Chạy: `Google Chrome --headless --no-pdf-header-footer --print-to-pdf=chrome-blank.pdf "data:text/html,<html><body></body></html>"` → pypdf.
- Kết quả: `Producer: Skia/PDF m158`, 1 trang, `extract_text() == ''`, trang không có `/Font` → bộ đọc ra `no_text_layer`. Proxy: Chrome CLI 158, không phải Chromium do Playwright tải; hai bên cùng backend Skia PDF (chưa kiểm chứng cho bản Chromium của Playwright 1.65.2).

---

## Fixture: Markdown → PDF/DOCX/TXT

### F1. reportlab + DejaVu Sans giữ dấu tiếng Việt qua vòng ghi → pypdf — ĐÚNG
- Plan: m1a A9 (dòng 40), Task 3 (dòng 161); tech.md dòng 188-189.
- Chạy (`pdf_spike.py` mục 1-2, `fixture_roundtrip.py`):
  ```python
  pdfmetrics.registerFont(TTFont("DV", ".../DejaVuSans.ttf")); c.setFont("DV", 11); c.drawString(50, y, line)
  ```
- Kết quả: 4 dòng có đủ thanh dấu (`ả ã ạ … ỵ đ Đ`, chữ hoa `ẢÃẠ…Ỵ`) ra **đúng từng dòng**, NFC; tiêu đề in bằng `DejaVuSans-Bold` cùng dòng vẫn tách dòng đúng. Một dòng 342 ký tự khác nhau (reportlab phải chia nhiều subset) vẫn ra đúng. Toàn bộ `spec.md` (dùng DejaVuSans cho cả code): 8 trang, câu 362/362, code 8/8, bảng 6/6, đọc 8 trang mất ~20 ms.

### F2. Khối code in bằng `--mono-font DejaVuSansMono.ttf` — SAI
- Plan: m1a Task 3 "Yêu cầu" (dòng 161): "khối code dùng `--mono-font`", lệnh container truyền `DejaVuSansMono.ttf`.
- Chạy: đọc cmap bằng fonttools; `fixture_roundtrip.py … DejaVuSansMono.ttf` rồi lại với `DejaVuSans.ttf`.
- Kết quả:
  - DejaVu Sans Mono 2.35 và 2.37 thiếu 23 chữ thường tiếng Việt; `langcover.txt` chính thức trong gói 2.37.3 ghi `vi Vietnamese … Sans Mono 76% (148/194)`.
  - Khối code của `spec.md` chứa 12 chữ thiếu (`ả ầ ắ ế ề ể ố ồ ổ ỗ ủ ử`). reportlab vẽ glyph `.notdef`, pypdf trả `"\x00"`: `'const int NORMAL_PRICE = 3500;      // đ\x00ng/kWh'`.
  - Độ phủ với Mono: câu **350/362 = 0,967** (< 0,98, tiêu chí cứng của Task 4 dòng 180), code **6/8**; PDF hiện ô vuông khi xem.
  - Với DejaVuSans cho code: 362/362, 8/8.
- Cách đúng: in khối code bằng `DejaVuSans.ttf` (hoặc font monospace có đủ tiếng Việt), hoặc thay từng ký tự thiếu trong cmap của Mono bằng DejaVuSans. Kiểm trước khi vẽ: `ord(ch) in pdfmetrics.getFont("MONO").face.charToGlyph`.

### F3. Lệnh container: `python:3.12-slim` + `apt-get install fonts-dejavu-core` có `DejaVuSans.ttf` và `DejaVuSansMono.ttf` ở `/usr/share/fonts/truetype/dejavu/` — ĐÚNG (theo metadata gói, không chạy container)
- Plan: m1a Task 3 (dòng 161).
- Kiểm: Docker Hub `_/python` ghi `3.12.16-slim-trixie, 3.12-slim-trixie, 3.12.16-slim, 3.12-slim` (tức Debian trixie). https://packages.debian.org/trixie/fonts-dejavu-core: bản `2.37-8`, `dep: fonts-dejavu-mono`. Danh sách file của `fonts-dejavu-core` chỉ có `DejaVuSans.ttf`, `DejaVuSans-Bold.ttf`, `DejaVuSerif*.ttf`; `DejaVuSansMono.ttf` nằm trong `fonts-dejavu-mono` (được kéo theo vì là Depends).
- Không chạy `docker run` vì luật của spike. Lưu ý: plan đòi "tiêu đề in đậm" nhưng CLI chỉ có `--font`, `--mono-font`; `DejaVuSans-Bold.ttf` có cùng thư mục, cần thêm tham số hoặc suy ra đường dẫn.

### F4. Giấy phép DejaVu cho phép sao chép, phân phối; việc nhúng vào PDF "(chưa kiểm chứng)" — ĐÚNG, và nay kiểm được việc nhúng
- Plan: m1a A9 (dòng 40).
- Đọc: https://dejavu-fonts.github.io/License.html; file `LICENSE_DEJAVU` (wheel matplotlib) và `LICENSE` (npm 2.37.3). Font là Bitstream Vera (bản quyền Bitstream), phần sửa của DejaVu là public domain, glyph Arev có bản quyền Tavmjong Bah. Giấy phép cho "use, copy, merge, publish, distribute", không được bán riêng font, bản sửa phải đổi tên, phải giữ thông báo bản quyền. Trang không nhắc tới việc nhúng vào tài liệu.
- Chạy: `TTFont(f)["OS/2"].fsType` (fonttools) và đọc lại font đã nhúng trong PDF.
- Kết quả: `fsType = 0` (Installable embedding, không hạn chế) ở DejaVuSans, -Bold, SansMono bản 2.35 và 2.37. reportlab tự từ chối font cấm nhúng (`reportlab/pdfbase/ttfonts.py:600-601`, `:674` `TTFError('Font does not allow subsetting/embedding')`) và đã nhúng thành công. Subset nhúng (`/AAAAAA+DejaVuSans`, ~40 KB) giữ bảng `name` có ID 0 (copyright Bitstream/Tavmjong Bah) và ID 13 (giấy phép), nên thông báo đi kèm bản sao. Đây không phải tư vấn pháp lý.

### F5. DOCX ghi bằng python-docx: `add_heading(text, 0)` là Title, style danh sách có trong template mặc định, bảng, run Courier New — ĐÚNG
- Plan: m1a Task 3 "Yêu cầu" (dòng 161, "(chưa kiểm chứng)" về style danh sách), Step 1 (dòng 163).
- Chạy (`docx_spike.py` mục 1-3, `text_spike.py`):
  ```python
  [s.name for s in Document().styles if s.type == WD_STYLE_TYPE.PARAGRAPH]; d.add_heading(t, 0); run.font.name = "Courier New"
  ```
- Kết quả: template có `Title`, `Heading 1`…`Heading 9`, `List Paragraph`, `List`, `List 2/3`, `List Bullet`, `List Bullet 2/3`, `List Number`, `List Number 2/3`, `List Continue…`; 100 style bảng, có `Table Grid`; không có style nào tên chứa "Code". `add_heading(level=0)` → `Title`/`Title`; `level=1..9` → `Heading N`/`HeadingN`; `level=10` → `ValueError`. Setter `font.name` ghi `w:rFonts` với `ascii` và `hAnsi` = `Courier New`, đọc lại ra `'Courier New'`. Tiếng Việt giữ nguyên. Vòng đầy đủ `spec.md` → DOCX → Markdown (bản thử): 25/25 tiêu đề đánh số, code 8/8.

### F6. Đoạn danh sách bằng style `List Bullet`/`List Number` làm độ phủ DOCX rớt dưới 0,98 — SAI (giữa Task 2, 3, 4)
- Plan: m1a Task 2 `source_sentences`/`normalize_text` (dòng 140-141, chỉ bỏ `` ` * _ # | > ``); Task 3 (dòng 161) "danh sách theo style danh sách"; Task 4 tiêu chí cứng `sentence_recall ≥ 0.98` (dòng 180) và A12 (dòng 44).
- Chạy: `scripts/docx_roundtrip.py` (spec.md → DOCX với `List Bullet`/`List Number` → Markdown → độ phủ theo đúng luật Task 2), rồi bản `docx_roundtrip_nolistmarker.py` bỏ dấu danh sách đầu dòng ở phía nguồn.
- Kết quả: số thứ tự và dấu đầu dòng là numbering của Word, không nằm trong `Paragraph.text` (`'Bỏ mọi dấu cách'`, không có `1.`). Câu nguồn vẫn giữ `- ` → **320/362 = 0,884**, nên python-docx trượt tiêu chí cứng, và ngưỡng theo A10 sẽ là 0,86. Bỏ `^\s*(?:[-*+]|\d+[.)])\s+` ở dòng nguồn → **362/362**.
- Cách đúng: `source_sentences` bỏ dấu danh sách đầu dòng trước khi tách câu (không phụ thuộc định dạng), hoặc `docx_to_markdown` thêm `- `/`1. ` cho đoạn có style `List Bullet*`/`List Number*` hoặc có `w:numPr`. Nên làm cả hai. PDF cũng bị y như vậy nếu script xuất in dấu `•` thay cho `-`.

---

## DOCX reader

### D1. `Document.iter_inner_content()` có ở 1.2.0, trả `Paragraph`/`Table` theo thứ tự tài liệu — ĐÚNG (kèm giới hạn)
- Plan: m1a Task 4 (dòng 178), Task 6 "Luật" (dòng 216); tech.md dòng 180 ("(chưa kiểm chứng exact recipe)").
- Chạy: `for blk in Document(io.BytesIO(data)).iter_inner_content(): isinstance(blk, Paragraph)`.
- Kết quả: đúng thứ tự Title, H1, đoạn, H2, bảng, 3 dòng code, … (`docx/document.py:180-182`). Giới hạn đã chạy thử:
  - Chỉ lấy con trực tiếp `./w:p | ./w:tbl` của body (`docx/oxml/document.py:82-88`): đoạn trong content control `w:sdt` bị bỏ.
  - `Paragraph.text` chỉ ghép `w:r | w:hyperlink` (`docx/oxml/text/paragraph.py:96-102`): chữ trong `w:ins` (track changes chưa chấp nhận), `w:fldSimple`, `w:smartTag` mất. Thử: đoạn có ba phần đó ra `'trước  liên kết'`.
  - Ô gộp ngang lặp lại: `[['gộp', 'gộp', 'c'], ['', '', '']]`.
  - Độ phủ trên đề thật có thể thấp hơn trên fixture vì các phần này (KHÔNG KIỂM ĐƯỢC khi chưa có đề thật).

### D2. Nhận tiêu đề: so `style.name`, rồi `style.style_id` dạng `HeadingN` cho Word bản địa hoá — SAI (thiếu)
- Plan: m1a Task 6 "Luật" (dòng 216, "(chưa kiểm chứng), test bằng file tự tạo"); tech.md dòng 180.
- Chạy (`docx_spike.py` mục 4): dựng 6 biến thể bằng cách đổi tên style:
  ```python
  h1 = d.styles["Heading 1"]; h1.style_id = "Tiu1"   # hoặc h1.name = "Tiêu đề 1", hoặc style tự tạo có w:outlineLvl
  ```
- Kết quả (style.name / w:name thô / style_id / outline level):
  - A. styleId bản địa `Tiu1`, `w:name="heading 1"` → `style.name='Heading 1'` (python-docx tự đổi `heading 1` thành `Heading 1`). Nhận được nhờ **name**.
  - B. `w:name="Tiêu đề 1"`, styleId `Heading1` → nhận được nhờ **style_id**.
  - C. đổi cả hai (`Tiêu đề 1`/`Tiu1`) → **cả name lẫn id đều trượt**.
  - D. style tự tạo `Tiêu đề chương` có `w:outlineLvl=0` → trượt.
  - E. style `Đề mục` dựa trên Heading 1 (`base_style`) → trượt.
  - F. đoạn Normal có `w:outlineLvl=0` trực tiếp → trượt.
  - Ở cả 6 ca, đọc outline level từ `pPr` của đoạn rồi theo chuỗi style/`base_style` đều ra 0. python-docx 1.2.0 không có API cho outline level (`hasattr(ParagraphFormat, "outline_level") == False`) → phải dùng XPath.
- Word tiếng Việt thật ghi gì vào `styles.xml` (tên hiển thị "Tiêu đề 1" hay khác; styleId ra sao): KHÔNG KIỂM ĐƯỢC (máy không có Word). Ca A là cách Word thường làm với style dựng sẵn (chưa kiểm chứng cho bản tiếng Việt); python-docx xử lý được qua `style.name`.
- Cách đúng: theo thứ tự `style.name` (`Title` → 1, `Heading N` → N+1) → `style_id` `^Heading(\d)$` → outline level (`w:outlineLvl/@w:val` 0–8 → cấp val+1; 9 là body text, bỏ qua), tìm ở đoạn trước rồi theo chuỗi style (mẫu ở "Chỉ dẫn").

### D3. Nhận khối code bằng font của run thuộc tập monospace hoặc style chứa "Code" — ĐÚNG cho fixture, thiếu cho file thật
- Plan: m1a Task 6 "Luật" (dòng 216).
- Chạy (`docx_spike.py` mục 5): bốn đoạn có cách gán font khác nhau, in `run.font.name`, `p.style.font.name`.
- Kết quả: run gán `font.name="Consolas"` → `'Consolas'` (nhận). Font nằm ở style đoạn (`Code Block` có `font.name='Consolas'`) → `run.font.name=None` (chỉ nhận vì tên style có "Code"; style tên khác như "Mã nguồn" sẽ trượt). `w:rFonts` chỉ có `hAnsi`/`cs` → `None`. Font theo theme (`asciiTheme`) → `None`. Getter chỉ đọc `w:ascii`.
- Cách đúng: font hiệu lực = `run.font.name` → `rFonts/@w:hAnsi` → `style.font.name` theo chuỗi `base_style`; so với tập monospace.

### D4. Bảng → bảng pipe; test "bảng 2×3 → đúng 2 hàng dữ liệu" — ĐÚNG phần chuyển, SAI/mơ hồ phần test
- Plan: m1a Task 6 "Luật" và Step 1 (dòng 216, 218).
- Chạy: `t = d.add_table(rows=2, cols=3)`, đọc `[[c.text for c in row.cells] for row in t.rows]`.
- Kết quả: `cell.text` nối các đoạn trong ô bằng `"\n"` (`'dòng 1\ndòng 2'`), nên đổi thành dấu cách là cần; `|` giữ nguyên trong ô nên phải thoát. `add_table(rows=2, cols=3)` là 2 hàng × 3 cột: nếu hàng đầu làm tiêu đề bảng pipe thì chỉ còn **1** hàng dữ liệu. Muốn "2 hàng dữ liệu" thì dựng `rows=3`, hoặc ghi rõ "2×3" nghĩa là 2 hàng dữ liệu.

### D5. Đếm hình bằng `w:drawing`, `w:pict` trong XML của đoạn — ĐÚNG ở body, sót hình trong bảng
- Plan: m1a Task 6 "Luật" (dòng 216).
- Chạy: `p._p.xpath(".//w:drawing | .//w:pict")` trên từng đoạn body; `tbl._tbl.xpath(...)` trên bảng.
- Kết quả: đoạn chứa ảnh → 1; ảnh nằm trong ô bảng không thuộc đoạn body nào, chỉ thấy khi xét XML của bảng (`imgs_in_table=1`).
- Cách đúng: đếm một lần trên cả body: `len(doc.element.body.xpath(".//w:drawing | .//w:pict"))`.

### D6. Chặn zip bomb trước python-docx bằng `zipfile` — ĐÚNG; cần bắt thêm lỗi của python-docx
- Plan: m1a A7 (dòng 38), Task 6 "Luật" và Step 1 (dòng 216, 218), Review Focus 5 (dòng 52).
- Chạy (`scripts/zip_spike.py`):
  ```python
  with dst.open("word/media/bomb.bin", "w") as f: [f.write(b"\0" * (1 << 20)) for _ in range(60)]
  total = sum(i.file_size for i in zipfile.ZipFile(io.BytesIO(bomb)).infolist())
  ```
- Kết quả:
  - DOCX có entry 60 MiB, `ZIP_DEFLATED`, ghi theo luồng: dựng trong **112 ms**, nặng **97.832 byte**, `sum(file_size)=63.740.720 > 52.428.800`.
  - Header nói dối (sửa `file_size` ở local header và central directory thành 1000, dữ liệu thật 10 MiB): `zipfile` chỉ trả tối đa `file_size` byte rồi ném `BadZipFile: Bad CRC-32` (`zipfile/__init__.py:977`, `:1191-1193`, CPython 3.14.7). Vậy chặn theo `file_size` khai báo là đủ với `zipfile` của CPython.
  - Đầu vào không phải zip → `zipfile.BadZipFile`.
  - python-docx 1.2.0 với gói hỏng ném các lỗi **khác loại nhau**: thiếu `word/document.xml` → `KeyError`; thiếu `[Content_Types].xml` → `KeyError`; `.docm` → `ValueError("… is not a Word file, content type is …")` (`docx/api.py:28-30`); XML entity bomb trong `document.xml` → `lxml.etree.XMLSyntaxError: Maximum entity amplification factor exceeded` (parser `resolve_entities=False`, `docx/oxml/parser.py:19`), chạy 1 ms, không tốn RAM.
- Cách đúng: giữ các bước kiểm trước của plan, và bọc `Document(io.BytesIO(data))` bằng `except Exception` → `ReaderError("parse_failed")` (plan chưa liệt kê `[Content_Types].xml`, `.docm`, XML hỏng).

---

## Markdown và TXT

### T1. `data.decode("utf-8-sig")` (lỗi → `parse_failed`), bỏ BOM, `\r\n` → `\n` — ĐÚNG
- Plan: m1a Task 7 (dòng 233), luật `split_markdown` (dòng 98), Review Focus 3 (dòng 50).
- Chạy (`scripts/text_spike.py`): giải mã 6 mẫu.
- Kết quả: UTF-8 có BOM + CRLF → `'# Tiêu đề\nDòng hai\n'`, không còn BOM. cp1258 (Windows tiếng Việt), UTF-16 có BOM (Notepad "Unicode"), latin-1 → `UnicodeDecodeError`, tức `parse_failed` (đúng ý plan; file UTF-16 sẽ bị từ chối). `\r` đơn lẻ (Mac cũ) không bị đổi. `str.splitlines()` còn tách cả ` `, `\x0c`, còn `split("\n")` thì không; nên dùng một cách thống nhất.

---

## Không kiểm được

- Ghi chú A4 "pypdf không trả cỡ chữ ổn định" (m1a dòng 35): không kiểm, vì plan không dựa vào cỡ chữ.
- Hành vi trên đề thật (Word → PDF/DOCX), styles của Word tiếng Việt: chưa có file (m1a A11).
- Lệnh `docker run --rm python:3.12-slim …` (m1a dòng 161): không chạy vì luật của spike; chỉ kiểm qua metadata gói (F3).

## Tổng

- ĐÚNG: 18 (P1, P2, P4, P5, P6, P7, P9, P10, P12, F1, F3, F4, F5, D1, D3, D5, D6, T1; D3 và D5 đúng với fixture nhưng thiếu cho file thật).
- SAI: 7 (P3 thiếu `pypdf[crypto]`; P8 Helvetica với "Nhập liệu"; P11 thiếu NFC; F2 DejaVuSansMono thiếu chữ Việt; F6 dấu danh sách làm DOCX rớt xuống 0,884; D2 thiếu fallback outline level; D4 test "2×3 → 2 hàng dữ liệu").
- KHÔNG KIỂM ĐƯỢC: 3 (ghi chú cỡ chữ ở A4, style của Word tiếng Việt thật, chạy `docker run`).

## Chỉ dẫn cho implementer

1. `ai/pyproject.toml`: runtime `"pypdf[crypto]~=7.3.1"` (kéo `cryptography>=43`), `"python-docx~=1.2.0"`; dev `"reportlab~=5.1.3"`.
2. Mở PDF:
   ```python
   from pypdf import PdfReader, PasswordType
   from pypdf.errors import DependencyError, PyPdfError
   logging.getLogger("pypdf").setLevel(logging.ERROR)  # pypdf log cả byte đầu file
   try:
       reader = PdfReader(io.BytesIO(data))              # tự thử mật khẩu rỗng
       if reader.is_encrypted and reader.decrypt("") == PasswordType.NOT_DECRYPTED:
           raise ReaderError("encrypted")
       n = len(reader.pages)                             # chỉ sau bước trên
   except DependencyError as e:
       raise ReaderError("encrypted", "aes without cryptography") from e
   except PyPdfError as e:
       raise ReaderError("parse_failed") from e
   for i, page in enumerate(reader.pages, start=1):      # page_number bắt đầu từ 0
       text = unicodedata.normalize("NFC", page.extract_text() or "")
       empty = not text.strip()
       try: n_img = len(page.images)
       except Exception: n_img = 0
   ```
   Bọc cả vòng `extract_text` (AES-128 ném `DependencyError` ở đây nếu thiếu cryptography).
3. Builder PDF trong test: Helvetica chỉ cho ASCII (`"2.1. Nhap lieu"`); mã hoá bằng `c.setEncrypt("pw")`; owner-only bằng `StandardEncryption("", ownerPassword="o", canPrint=0, canCopy=0)`; trang trắng bằng `c.showPage()` không vẽ gì.
4. Script xuất fixture: `pdfmetrics.registerFont(TTFont("DV", "DejaVuSans.ttf"))`, `TTFont("DVB", "DejaVuSans-Bold.ttf")`; **khối code dùng DejaVuSans**, không dùng DejaVuSansMono, hoặc kiểm `ord(ch) in pdfmetrics.getFont("MONO").face.charToGlyph` và đổi font cho ký tự thiếu. Xuống dòng bằng `reportlab.lib.utils.simpleSplit(text, font, size, width)`.
5. Độ phủ (Task 2): trước khi tách câu, bỏ dấu danh sách ở đầu dòng nguồn: `re.sub(r"^\s*(?:[-*+]|\d+[.)])\s+", "", line)`.
6. DOCX ghi: `d.add_heading(text, 0)` → `Title`; `d.add_paragraph(text, style="List Bullet" | "List Number")`; `t = d.add_table(rows=r, cols=c); t.style = "Table Grid"; t.cell(i, j).text = v`; code `p.add_run(line).font.name = "Courier New"`.
7. DOCX đọc:
   ```python
   from docx.oxml.ns import qn
   def heading_level(p) -> int | None:
       name = p.style.name                      # 'heading 1' trong XML đã thành 'Heading 1'
       if name == "Title": return 1
       if m := re.fullmatch(r"Heading ([1-9])", name): return int(m[1]) + 1
       if m := re.fullmatch(r"Heading([1-9])", p.style.style_id or ""): return int(m[1]) + 1
       el = p._p.pPr.find(qn("w:outlineLvl")) if p._p.pPr is not None else None
       st = p.style
       while el is None and st is not None:
           el = st.element.pPr.find(qn("w:outlineLvl")) if st.element.pPr is not None else None
           st = st.base_style
       v = int(el.get(qn("w:val"))) if el is not None else 9
       return v + 2 if v < 9 else None          # outlineLvl 0 = Heading 1 = "##"; 9 = body text
   ```
   (Cấp ở đây là số `#`; Title = `#`, Heading 1 = `##`, khớp với `add_heading(…, 0)` cho `#` của Task 3. Đã chạy hàm này trong `scripts/check_guide_snippets.py`: Title→1, Heading 1→2, Heading 3→4, Heading 2 đổi cả tên lẫn id→3, style dựa trên Heading 1→2, `outlineLvl=2` trực tiếp→4, `outlineLvl=9`→`None`, Normal→`None`. Snippet mở PDF ở mục 2 cũng đã chạy: AES thiếu cryptography→`encrypted`, RC4 owner-only đọc được, RC4 user pw→`encrypted`, PDF trắng của Chrome→trang rỗng.)
   Font hiệu lực cho code: `run.font.name or run._r.rPr.rFonts.get(qn("w:hAnsi"))` (kiểm `rPr`/`rFonts` khác `None`), rồi `style.font.name` theo `base_style`. Đoạn trống nằm giữa hai đoạn code không được đóng khối rào. Đếm hình: `len(doc.element.body.xpath(".//w:drawing | .//w:pict"))`. Ô bảng: `c.text.replace("|", r"\|").replace("\n", " ")`.
8. Chặn DOCX: `zipfile.ZipFile` (`BadZipFile` → `parse_failed`); `"word/document.xml" in z.namelist()`; `len(infos) > docx_max_entries or sum(i.file_size for i in infos) > docx_max_uncompressed_bytes` → `limit_exceeded`; sau đó `try: Document(io.BytesIO(data)) except Exception → parse_failed`. Test bomb: `with z.open("word/media/x.bin", "w") as f:` ghi 60 lần `b"\0" * (1 << 20)` (khoảng 100 KB, khoảng 0,1 s).
9. MD/TXT: `data.decode("utf-8-sig")` (`UnicodeDecodeError` → `parse_failed`), `.replace("\r\n", "\n")`, rồi `unicodedata.normalize("NFC", …)`.
10. Test E2E PDF trắng (M1i): `page.pdf()` của một trang rỗng không có `/Font` và `extract_text() == ''` (đã thấy với Chrome 158), nên không cần `blank-pdf.ts`.

---

## Kiểm tra lại

Người kiểm độc lập, 2026-12-11. Không dùng lại script hay file đầu vào của spike trên; mọi đầu vào sinh lại. Script và output: `<scratch>/spikes/check-ai-docs/scripts/`, `.../check-ai-docs/out/`.

Phiên bản: Python 3.14.7 (`/opt/homebrew/bin/python3.14`) cho hai venv; thêm Python 3.9.6 (`/usr/bin/python3`, Xcode CLT) chỉ để chạy `zipfile` ở phiên bản cũ hơn 3.12 (máy không có `python3.12` hay `uv`, nên 3.12 được kẹp giữa 3.9 và 3.14 chứ không chạy trực tiếp). `venv-plain`: pypdf 7.3.1, python-docx 1.2.0, lxml 6.2.1, **không** có cryptography. `venv-gen`: `pypdf[crypto]==7.3.1` (cryptography 51.0.1, cffi 2.1.1), pikepdf 10.18.4 (qpdf 12.4.2), python-docx 1.2.0.

Ba claim được chọn vì sai thì tốn nhất: P3 (đổi dependency runtime và ánh xạ mã lỗi), F6 (làm trượt tiêu chí cứng `sentence_recall ≥ 0.98` của Task 4, kéo theo dừng lane theo A12), D6 (ghi ĐÚNG nhưng chỉ chạy với 10 MiB trên 3.14; nếu sai thì lỗ hổng bộ nhớ lọt qua mà test của plan không bắt).

### K1. P3 (AES cần `pypdf[crypto]`) — XÁC NHẬN, thêm một lưu ý
- Chạy: `scripts/make_enc.py` sinh 6 PDF bằng **pikepdf/qpdf** (nguồn sinh khác pypdf): RC4-128 (`R=3`), AES-128 (`R=4, aes=True`), AES-256 (`R=6`), mỗi loại có bản owner-only (`user=""`) và bản có user password. `scripts/read_enc.py` đọc theo thứ tự `PdfReader(BytesIO) → is_encrypted → decrypt("") → len(pages) → pages[0].extract_text()`.
- Kết quả với pypdf 7.3.1, không có cryptography (`out/read_enc_plain.txt`):
  - `aes_128_owner_only`: lỗi ở `extract_text`: `DependencyError: cryptography>=3.1 is required for AES algorithm`.
  - `aes_256_owner_only`, `aes_256_userpw`: lỗi ngay ở `PdfReader()`: `DependencyError`.
  - `aes_128_userpw`, `rc4_128_userpw`: `decrypt("")` → `NOT_DECRYPTED`, `len(pages)` → `FileNotDecryptedError` (tức `encrypted` theo A8, đúng).
  - `rc4_128_owner_only`: đọc được `'Hello AES check'`.
- Với `pypdf[crypto]` (`out/read_enc_crypto.txt`): cả 3 file owner-only đọc được chữ, cả 3 file có user password → `NOT_DECRYPTED`. Đúng như A8.
- `DependencyError.__mro__` = `DependencyError, Exception, BaseException, object`; `issubclass(DependencyError, PyPdfError) is False`. Vị trí spike trích đúng: `pypdf/errors.py:12`, `:19`; `pypdf/_crypt_providers/_fallback.py:69-77`. METADATA pypdf 7.3.1 dòng 27: `Requires-Dist: cryptography>=43 ; extra == "crypto"` (có thêm extra `cryptodome` dùng pycryptodome).
- Lưu ý mới: snippet mục 2 của "Chỉ dẫn" **viết như hiện tại** (`extract_text` nằm ngoài `try`) vẫn để lọt lỗi khi thiếu cryptography: `aes_128_owner_only -> LEAK DependencyError from extract_text`. Có `pypdf[crypto]` thì không lọt. Implementer phải làm cả hai: ghim `pypdf[crypto]` và bắt `DependencyError` quanh cả vòng `extract_text`.
- Không kiểm được: câu "PDF khoá sửa/in xuất từ Word/Acrobat thường dùng AES" (máy không có Word/Acrobat). Kết luận không phụ thuộc câu này.
- Cần người điều phối chốt: m1a dòng 23 ghi "Không thêm gì khác vào `ai/pyproject.toml`", còn extra `[crypto]` kéo `cryptography`, `cffi`, `pycparser` vào runtime.

### K2. F6 (dấu danh sách làm độ phủ DOCX rớt còn 0,884) — XÁC NHẬN, con số khớp
- Chạy `scripts/docx_lists.py`, tự viết lại ba phần: (1) bộ xuất `spec.md` → DOCX (`add_heading(t, level-1)`; danh sách `List Bullet`/`List Number`, thêm ` 2` cho mục thụt lề; `add_table`; mỗi dòng code một run `Courier New`), (2) `docx_to_markdown` theo đúng luật Task 6 (luật này không nói gì về danh sách), (3) `normalize_text`/`source_sentences` theo Task 2.
- python-docx: `Paragraph.text` của đoạn `List Bullet` đầu tiên là `'CĐR1. Phân rã một bài toán thành các hàm'`: không có dấu đầu dòng.
- Kết quả (`out/docx_lists.txt`):
  - DOCX theo plan: **320/362 = 0,884**. Cả 42 câu thiếu đều bắt đầu bằng `- `; `spec.md` có đúng 42 dòng `-`, mỗi dòng mất câu đầu tiên.
  - Plan không nói tách câu trước hay chuẩn hoá trước. Nếu chuẩn hoá trước: 330/369 = 0,894, vẫn < 0,98.
  - Danh sách số (`1. `) không gây thiếu, vì `1.` + dấu cách bị tách thành câu dưới 3 từ và bị bỏ.
  - Chỉ cần một trong hai cách sửa là đủ: bỏ dấu danh sách trong `source_sentences`, hoặc `docx_to_markdown` phát `- `/`1. ` cho style `List Bullet*`/`List Number*`. Mỗi cách cho 362/362 (thứ tự kia: 369/369). MD vẫn 1,000 sau khi sửa.

### K3. D6 (chặn zip bomb theo `file_size` khai báo) — BÁC BỎ: ĐÚNG → **SAI**
- Spike đúng một nửa: `zipfile` chỉ **trả về** tối đa `file_size` byte rồi ném `Bad CRC-32`. Nhưng nó giải nén **cả member vào RAM trước khi cắt**. `ZipFile.read` gọi `ZipExtFile.read()` → `_read1(self.MAX_N)` (`zipfile/__init__.py:1090-1091`, 3.14.7). Với deflate, `_read1` gọi `decompress(data, n)` với `n = MAX_N` (`:1181`), sau đó mới chạy `data = data[:self._left]` (`:1191`). Với BZIP2/LZMA thì gọi `decompress(data)` không giới hạn. `MAX_N` là `1 << 31 - 1` (= 1 GiB vì thứ tự toán tử) ở 3.9 (`zipfile.py:779`) và `(1 << 31) - 1` (≈ 2 GiB) ở 3.14 (`:961`). python-docx đọc mỗi part bằng `self._zipf.read(...)` (`docx/opc/phys_pkg.py:83`).
- Chạy `scripts/zip_lying.py` (chỉ stdlib, chạy trên cả 3.9.6 và 3.14.7, mỗi lần đọc một tiến trình mới). Member `word/document.xml` khai báo 1000 B; `sum(file_size)=1008` nên qua guard của plan (`out/zip_make.txt`, `out/zip_read.txt`):

  | File (dung lượng thật trên đĩa) | Dữ liệu thật | 3.9 `read()` | 3.14 `read()` | 3.9 đọc từng khúc 64 KiB | 3.14 đọc từng khúc 64 KiB |
  |---|---|---|---|---|---|
  | deflate (1,57 MB) | 1536 MiB | 1045 MiB | 2840 MiB | 18 MiB | 18 MiB |
  | bzip2 (**656 B**) | 512 MiB | 536 MiB | 1045 MiB | 536 MiB | 1045 MiB |
  | LZMA (76 KB) | 512 MiB | 540 MiB | 1050 MiB | 471 MiB | 911 MiB |

  Đây là RSS cực đại; baseline 18–19 MiB. Mọi lần đọc đều kết thúc bằng `BadZipFile: Bad CRC-32`, nhưng chỉ **sau khi** đã cấp phát hết lượng RAM trên.
- Chạy `scripts/docx_bomb.py` với python-docx 1.2.0 trên 3.14.7: dùng DOCX hợp lệ (`Document().save`), thay `word/document.xml` bằng 1 GiB dữ liệu thật nhưng khai báo 1000 B (`out/docx_bomb.txt`):
  - deflate (file 1,08 MB): guard của plan cho qua; python-docx ném `BadZipFile: Bad CRC-32`, RSS cực đại **2081 MiB**.
  - deflate, CRC giả bằng `crc32(bytes(1000))`: guard cho qua, **không còn lỗi CRC**, python-docx ném `XMLSyntaxError`, RSS cực đại 2081 MiB. Vậy kiểm CRC không cứu được.
  - bzip2 (file **36,8 KB**): guard cho qua, RSS cực đại 2082 MiB.
  - Mỗi lần mất 0,2–0,7 s, nên timeout 60 s của Task 7 không bắt được. Tăng dữ liệu thật lên (bzip2 nén số 0 khoảng 1:800.000) thì worker hết RAM.
- 3.12: không chạy được vì máy không có binary. Cơ chế giống nhau ở 3.9 và 3.14, nên suy ra 3.12 cũng vậy (chưa chạy trực tiếp).
- Cách đúng (đã chạy, hàm `bounded_check` trong `scripts/docx_bomb.py`): giữ guard của plan, rồi xét từng entry:
  - entry mã hoá (`flag_bits & 1`) hoặc `compress_type` không thuộc `{ZIP_STORED, ZIP_DEFLATED}` → `parse_failed`. OOXML chỉ dùng stored/deflate: (chưa kiểm chứng).
  - tự inflate dữ liệu thô bằng `zlib.decompressobj(-15).decompress(buf, 64 KiB)` theo vòng lặp; vượt `info.file_size` → `limit_exceeded`; hết dữ liệu mà khác `file_size` → `parse_failed`.

  Kết quả: cả 3 DOCX bomb bị chặn với RSS cực đại ≤ 21 MiB. `ok.docx` và hai DOCX `spec.md` (185 đoạn) của spike trên qua guard và đọc bình thường (37 MiB). Đọc từng khúc bằng `z.open(info).read(65536)` **không đủ**: cách này chặn được bộ nhớ với deflate, nhưng bzip2/LZMA vẫn lên tới 1 GiB, và CRC giả khiến nó tưởng file hợp lệ. Chưa thử DOCX do Word sinh có ZIP64 hay data descriptor; hàm dùng kích thước trong central directory, giống `zipfile`.
- Test cần thêm vào m1a Task 6 Step 1: DOCX có `word/document.xml` khai báo 1000 B nhưng dữ liệu thật ≥ 64 MiB, một bản deflate và một bản bzip2 → `limit_exceeded`/`parse_failed`, không gọi tới python-docx. Bản bzip2 chỉ nặng vài trăm byte đến vài chục KB, dựng trong khoảng 2,5 s.

### Tổng sau khi kiểm lại
- P3: xác nhận SAI, kèm lưu ý snippet trong "Chỉ dẫn" mục 2 làm lọt `DependencyError` nếu chỉ áp dụng snippet mà không ghim `pypdf[crypto]`.
- F6: xác nhận SAI (0,884; chuẩn hoá trước thì 0,894).
- D6: đổi từ ĐÚNG sang **SAI**. Bảng tổng của spike thành ĐÚNG 17, SAI 8, KHÔNG KIỂM ĐƯỢC 3.

### Chỉ dẫn bổ sung cho implementer (thay mục 8 ở trên)
```python
import io, struct, zipfile, zlib

def check_docx_zip(data: bytes, limits: ReaderLimits) -> None:
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
        infos = z.infolist()
        if "word/document.xml" not in z.namelist():
            raise ReaderError("parse_failed")
        if len(infos) > limits.docx_max_entries or sum(i.file_size for i in infos) > limits.docx_max_uncompressed_bytes:
            raise ReaderError("limit_exceeded")
        for info in infos:
            if info.flag_bits & 0x1 or info.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
                raise ReaderError("parse_failed")
            n, m = struct.unpack_from("<HH", data, info.header_offset + 26)
            start = info.header_offset + 30 + n + m
            raw = data[start : start + info.compress_size]
            if info.compress_type == zipfile.ZIP_STORED:
                actual = len(raw)
            else:
                d, actual, buf = zlib.decompressobj(-15), 0, raw
                while True:
                    out = d.decompress(buf, 64 * 1024)   # giới hạn bộ nhớ mỗi bước
                    actual += len(out)
                    if actual > info.file_size:
                        raise ReaderError("limit_exceeded")  # header khai báo sai kích thước
                    buf = d.unconsumed_tail
                    if d.eof or (not buf and not out):
                        break
            if actual != info.file_size:
                raise ReaderError("parse_failed")
    except (zipfile.BadZipFile, struct.error, zlib.error) as e:
        raise ReaderError("parse_failed") from e
# sau đó mới Document(io.BytesIO(data)), bọc except Exception -> parse_failed (D6 cũ)
```
Đã chạy nguyên snippet này (`scripts/check_snippet.py`, `out/check_snippet.txt`) với `ReaderError`/`ReaderLimits` giả có cùng tên trường:
- `bzip2.docx` → `parse_failed`; `deflate.docx`, `deflate_forgedcrc.docx` → `limit_exceeded`; `b"hello world"` → `parse_failed`.
- `ok.docx` và hai DOCX `spec.md` → qua.
- RSS cực đại 23 MiB.
