# Runbook đo M4 (bộ bài lỗi cài sẵn, bộ bài tấn công sandbox)

Hai tiêu chí xong của M4 ([bản thiết kế](../superpowers/specs/2026-12-10-smartassign-v2-design.md) mục 17): lỗi cài sẵn bị bắt đúng nhãn, và tấn công cơ bản không thoát sandbox. Không gọi nhà cung cấp LLM, không cần MongoDB, không cần key. Kết quả ghi vào `docs/eval/results/<ngày>-m4/`, `<ngày>` là ngày chạy (`YYYY-MM-DD`).

## 1. Điều kiện

- Đứng ở gốc repo, code trong `ai/` đã commit hết: `summary.md` ghi commit và ghi rõ khi cây làm việc còn thay đổi.
- Venv của `ai/` cài theo `ai/README.md`. `docker context show` in `colima`.
- Image của sandbox đã kéo theo digest (một lần):

  ```bash
  docker pull gcc:14.4.0@sha256:ae5dd864170e7b0829922d8f25a9bf69443d304ef2b86aef6f86b858a4899779
  ```

- Máy đang rảnh. Test chạy thường có hạn 1 giây; máy tải cao thì bài `procfd-flood` có thể ra "không đo được".

## 2. Đo

Mỗi lần chạy dùng một thư mục `--out` **mới**: chạy hỏng giữa chừng thì `summary.md` cũ còn nằm lại và dễ bị đọc nhầm.

```bash
NGAY=$(date +%F)
export DOCKER_HOST="unix://$HOME/.colima/default/docker.sock"
(cd ai && .venv/bin/python -m evaluation.m4_bench faults --out "../docs/eval/results/$NGAY-m4/faults"); echo "exit $?"
(cd ai && .venv/bin/python -m evaluation.m4_bench attacks --out "../docs/eval/results/$NGAY-m4/attacks"); echo "exit $?"
```

`faults` mất khoảng 2 phút, `attacks` khoảng nửa phút (Colima, arm64).

## 3. Đọc kết quả

Đọc **cả mã thoát lẫn `summary.md`**.

| Mã thoát | Nghĩa | Làm gì |
|---|---|---|
| 0 | Mọi bài lỗi đúng nhãn, hoặc mọi bài tấn công bị chặn | Dùng được |
| 1 | Có bài tấn công lọt hoặc bài sai nhãn. Lệnh hỏng giữa chừng cũng ra 1, khi đó không có `summary.md` mới | Không sửa số. Tìm nguyên nhân, sửa kèm test, đo lại |
| 2 | Không dùng được sandbox (Docker tắt, thiếu image), hoặc gõ sai đối số | Sửa môi trường, chạy lại |
| 3 | Có bài không đo được, phần còn lại đúng | Chạy lại một lần trên máy rảnh. Lặp lại thì phải điều tra: khoá bị mất cũng có thể hiện thành "không đo được" |

- `faults`: mọi nhãn P = R = 1 và 15/15 bài đúng hoàn toàn nhãn (14 biến thể và lời giải đúng). Dò rò rỉ bằng LeakSanitizer chạy được dưới đủ các khoá của sandbox, nên `memory_leak` cũng được đo.
- `attacks`: bị chặn 15/15.
- Docker mất kết nối giữa chừng (mã 2) làm mất cả kết quả "lọt" đã thấy trước đó: chạy lại từ đầu, không suy ra gì.
- Sau khi đo, hai lệnh kiểm đồ sót ở `deploy/README.md` (mục "Chạy `runner`") không in gì khi không có lượt nào khác đang chạy.

Viết `docs/eval/results/<ngày>-m4/README.md`: lệnh, commit, image, giới hạn, máy, hai bảng **chép nguyên** từ `summary.md`, và các giới hạn ở mục 7. Rồi commit thư mục kết quả.

## 4. Kiểm chéo nhãn (O8, chủ repo)

Nhãn lỗi và mọi file `expected` do cùng một phía soạn. Trước khi dùng số trong luận văn, thành viên thứ hai:

1. Đọc `ai/evaluation/fixtures/sample-solutions/faults/manifest.json`, so từng nhãn với chỗ sai trong `charging.cpp` của biến thể.
2. Tính tay từng `expected` theo đề mẫu, theo hướng dẫn ở `ai/evaluation/fixtures/sample-tests/README.md`.
3. Ghi vào README kết quả: đã kiểm chéo ngày nào, chỗ nào phải sửa. Không ghi tên, MSSV.

## 5. Đổi trình biên dịch (O4)

Trình biên dịch tham chiếu là image ở mục 1. Biết phiên bản g++ của máy chấm thật thì đặt `SANDBOX_IMAGE=<image>@sha256:<digest>` (bắt buộc có digest) cho `runner` và cho hai lệnh đo, kéo image đó, rồi đo lại cả hai bộ. Đổi mặc định trong code thì sửa cùng lúc `ai/runner/docker_sandbox.py`, `.github/workflows/ci.yml` và `deploy/README.md`.

## 6. Vận hành `runner`

Cách chạy: `deploy/README.md`, mục "Chạy `runner`".

**`STUDENT_REF_SECRET` (O7, chủ repo).** Backend dừng lúc khởi động nếu thiếu. Sinh bằng `openssl rand -hex 32`, dán vào `backend/.env` của mỗi môi trường bằng trình soạn thảo; mỗi môi trường một giá trị, khác `USER_REF_SECRET`. Không đổi giữa học kỳ: đổi thì mã của cùng một sinh viên đổi theo.

**Atlas (O5, chủ repo).** `runner` cầm socket Docker nên không dùng chung user MongoDB với backend. Tạo role riêng trên database của ứng dụng, chỉ gồm:

- `find` trên `documents.files`, `documents.chunks` (bucket GridFS);
- `find`, `update` trên `jobs`.

Gán role đó cho một user riêng, đặt URI vào `MONGODB_URI` của `ai/runner/.env` (git bỏ qua), rồi chạy `python -m runner` trên máy có Docker. Service `runner` của compose dev luôn dùng `mongo` cục bộ. `ai-api` tạo index của `jobs` nên phải khởi động trước ít nhất một lần. Danh sách quyền suy từ code, chưa chạy thử trên Atlas (chưa kiểm chứng).

**Theo dõi.**

- `python -m runner health` (cũng là healthcheck của compose) chỉ kiểm MongoDB, Docker và image. Nó **không thấy** vòng lặp chính bị kẹt: khi đó container vẫn `healthy`, chỉ có dòng log `runner_stuck` thay cho `runner_alive` mỗi 60 giây. Thấy `runner_stuck` thì khởi động lại `runner`; job được nhận lại khi hết lease (120 giây).
- Mỗi `runner` một `RUNNER_ID`. Trùng thì chúng xoá container của nhau lúc khởi động.
- Dừng `runner` chờ tới 120 giây là bình thường: nó làm nốt job trong tối đa 100 giây.

## 7. Giới hạn phải nêu trong luận văn (O9)

- Sandbox dùng chung kernel với VM Docker. Các khoá chặn những cách thoát cơ bản trong bộ tấn công, không chặn lỗ hổng của kernel hay của Docker.
- P = R = 1 là trên các lỗi **cài sẵn**, mỗi nhãn vài biến thể, người viết bài cũng là người viết nhãn. Đây không phải độ chính xác trên bài thật của sinh viên.
- Trần cả lượt: 200 case, 100 MiB dữ liệu test sau giải nén, 600 giây. Hết giờ thì case còn lại "chưa chạy".
- Kiểm quy định (S1) đọc mã nguồn, không chạy bộ tiền xử lý. Nối token lọt qua: bài in bằng `co##ut` vẫn đạt `rule:no_output`. `main` giấu sau macro chỉ bị bắt lúc liên kết. Trigraph và vài dạng literal của chuẩn C++ cũ lọt qua. `__has_include` và chỉ thị nằm trong raw string không bị báo, dù chúng không nạp file nào. `#include` qua macro bị báo theo tên macro, kể cả khi macro trỏ tới thư viện được phép. S1 là kiểm tra quy định, không phải ranh giới an toàn.
- Trần 256 MiB của tiến trình phân tích S1 chỉ có trên Linux. Chạy `runner` thẳng trên macOS thì một file cố ý phá chiếm được khoảng 900 MB trong tối đa khoảng 1 giây.
- Bài in ra dòng giống báo cáo của UBSan thì bị ghi nhầm là có hành vi không xác định; chỉ làm hỏng kết quả tự kiểm tra của chính bài đó.
- Thời gian đo phụ thuộc máy và tải.
- Mọi số ở đây đo trên arm64. Trên amd64 (`ubuntu-24.04` của GitHub) chưa có số: ASan có khởi động được không, thời gian của `procfd-flood`, `include-dev-zero`, `template-bomb` (chưa kiểm chứng). Job CI `sandbox` in bảng bốn số này ở bước "Show amd64 timings near the limits" và ở trang tóm tắt của lần chạy; đọc sau lần đẩy đầu tiên (O6).
