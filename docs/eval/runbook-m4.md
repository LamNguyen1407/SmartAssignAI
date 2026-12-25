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

Lệnh **xoá** `results.jsonl` và `summary.md` cũ trong `--out` ngay khi bắt đầu, nên chạy hỏng giữa chừng thì thư mục không còn báo cáo nào để đọc nhầm. Vì vậy không trỏ `--out` vào một thư mục kết quả đã commit; đo lại thì dùng thư mục mới (ví dụ `<ngày>-m4-r2`).

```bash
NGAY=$(date +%F)
export DOCKER_HOST="unix://$HOME/.colima/default/docker.sock"
(cd ai && .venv/bin/python -m evaluation.m4_bench faults --out "../docs/eval/results/$NGAY-m4/faults"); echo "exit $?"
(cd ai && .venv/bin/python -m evaluation.m4_bench attacks --out "../docs/eval/results/$NGAY-m4/attacks"); echo "exit $?"
```

Đo ngày 2026-12-24 trên cây đã gộp M3 (Colima, arm64, máy không rảnh): `attacks` với đủ 18 bài mất 120 giây, `faults` mất 164 giây. Lần đo đầu, cùng ngày, chỉ có 15 bài tấn công; ba bài thêm sau đó (`stop-wrapper`, `fifo-output`, `constexpr-bomb`) đều chờ tới hết hạn nên bộ này nay chạy lâu hơn.

## 3. Đọc kết quả

Đọc **cả mã thoát lẫn `summary.md`**.

| Mã thoát | Nghĩa | Làm gì |
|---|---|---|
| 0 | Mọi bài lỗi đúng nhãn, hoặc mọi bài tấn công bị chặn | Dùng được |
| 1 | Có bài tấn công lọt, hoặc bài sai nhãn (kể cả bài mới đo được một phần mà phần đã đo có nhãn sai). Lệnh hỏng giữa chừng cũng ra 1, khi đó trong `--out` không có `summary.md` | Không sửa số. Tìm nguyên nhân, sửa kèm test, đo lại |
| 2 | Không dùng được sandbox (Docker tắt, thiếu image), hoặc gõ sai đối số; không có `summary.md` | Đọc stderr trước: bài tấn công đã lọt trước khi mất sandbox được in ở đó, coi như mã 1. Không có bài nào thì sửa môi trường, chạy lại |
| 3 | `faults`: có bài không đo được, phần còn lại đúng. `attacks`: có bài không chứng minh được cuộc tấn công đã diễn ra, nên không kết luận khoá có giữ hay không | Chạy lại một lần trên máy rảnh. Lặp lại thì phải điều tra: khoá bị mất cũng có thể hiện thành "không đo được" |

- `faults`: mọi nhãn P = R = 1 và 15/15 bài đúng hoàn toàn nhãn (14 biến thể và lời giải đúng), đo lại ngày 2026-12-24 trên cây đã gộp M3, sau khi quy tắc bộ nhớ đổi ở `711b86c`. Dò rò rỉ bằng LeakSanitizer chạy được dưới đủ các khoá của sandbox, nên `memory_leak` cũng được đo.
- `attacks`: bị chặn 18/18, lọt 0, không đo được 0 (đo ngày 2026-12-24 trên cây đã gộp M3, [`2026-12-24-m4-r2`](results/2026-12-24-m4-r2/README.md)). Lần đo đầu, [`2026-12-24-m4`](results/2026-12-24-m4/README.md), ghi 15/15 vì bộ bài khi đó có 15 bài.
- Docker mất kết nối giữa chừng (mã 2) thì không có báo cáo, nhưng các bài đã lọt trước đó được in ra stderr sau dòng "Bài tấn công đã lọt trước khi mất sandbox:". Có dòng đó thì ghi lại và điều tra như mã 1; không có thì chạy lại từ đầu, không suy ra gì về các bài chưa in.
- Trong `faults`, `other:compile_time_limit`, `other:compile_memory_limit`, `other:analysis_timeout`, `other:build_failed` và các nhãn khác trong `UNMEASURED_LABELS` (`ai/evaluation/m4_bench.py:85`) nghĩa là môi trường không cho kết quả: bài đó tính là không đo được, không phải bắt đúng hay sai lỗi. Hai số ở trên đo trước khi có luật này.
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
- Bộ bài lỗi **không thử** nhiều phần của bộ phát hiện, nên P = R = 1 chỉ nói về đúng các bài đã gán nhãn. Người soát M4 sửa hỏng bộ kiểm quy định rồi tính lại nhãn S1 của 15 bài, không nhãn nào đổi khi:
  - bỏ 10 trong 12 tên hàm, luồng in ra (`ai/runner/rules.py:11-24`), chỉ giữ `cerr` và `clog`;
  - bỏ qua mọi `#include "…"`, chỉ xét `#include <…>`; hoặc bỏ qua `#import`, `#include_next`;
  - không nối dòng kết thúc bằng `\`;
  - `rule:no_output` tính cả từ nằm trong comment và chuỗi; hoặc `rule:no_main` bắt mọi token `main`, hay cả `main` trong class.

  Bộ bài cũng không thử so sánh `exact` (nhóm test mẫu dùng `trim`, `ai/evaluation/sample_assignment.py:87`) và không có nhãn `memory_error`, `undefined_behavior` (`ai/evaluation/m4_bench.py:46-52`). Cả hai bài `time_limit` đều là vòng lặp vô hạn, không có bài chỉ chạy chậm. Các phần của S1 có unit test riêng (`ai/tests/runner/test_rules.py`, `ai/tests/cpp/`), nhưng không nằm trong con số này.
- Trần cả lượt: 200 case, 100 MiB dữ liệu test sau giải nén, 600 giây. Hết giờ thì case còn lại "chưa chạy".
- Kiểm quy định (S1) đọc mã nguồn, không chạy bộ tiền xử lý. Nối token lọt qua: bài in bằng `co##ut` vẫn đạt `rule:no_output`. `main` giấu sau macro chỉ bị bắt lúc liên kết. Trigraph và vài dạng literal của chuẩn C++ cũ lọt qua. `__has_include` và chỉ thị nằm trong raw string không bị báo, dù chúng không nạp file nào. `#include` qua macro bị báo theo tên macro, kể cả khi macro trỏ tới thư viện được phép. S1 là kiểm tra quy định, không phải ranh giới an toàn.
- Trần 256 MiB của tiến trình phân tích S1 chỉ có trên Linux. Chạy `runner` thẳng trên macOS thì một file cố ý phá chiếm được khoảng 900 MB trong tối đa khoảng 1 giây.
- Bài in ra dòng giống báo cáo của UBSan thì bị ghi nhầm là có hành vi không xác định; chỉ làm hỏng kết quả tự kiểm tra của chính bài đó.
- Kết quả "không phát hiện lỗi bộ nhớ" có thể là giả: bài có rò rỉ mà kết thúc bằng `_exit(0)`, hoặc tự định nghĩa `__lsan_default_suppressions`, vẫn nhận `memoryClean: true` (người soát M4 đã chạy cả hai; `ai/runner/pipeline.py:204`, `ai/runner/pipeline.py:550-554`). Cũng chỉ làm sai kết quả của chính bài đó.
- Sandbox không có `/dev/shm` (`ai/runner/docker_sandbox.py:290`): bài dùng bộ nhớ chia sẻ POSIX (`shm_open`) hỏng khi tự kiểm tra. Hàng đợi thông điệp POSIX (`mq_open`) cũng không tạo được (`ai/runner/docker_sandbox.py:305`).
- Biên dịch bị dừng vì quá hạn được báo là `time_limit`, không phải lỗi biên dịch. Lượt có mã thoát 124 hoặc 137 mà đã dùng ít nhất 95 % hạn thì tính là hết giờ (`ai/runner/docker_sandbox.py:82`, `ai/runner/docker_sandbox.py:378-381`), vì đồng hồ của VM Colima và của Mac lệch nhau; chương trình tự thoát bằng hai mã đó sát hạn cũng bị ghi là `time_limit`.
- M4 không dọn dữ liệu cũ. Bài nộp và file GridFS của nó, zip test đã thay, file khung cũ và job của `ai-api` ở lại mãi; chỉ `selfcheckquotas` tự hết hạn (`backend/src/model/schemas/selfCheckQuota.schema.ts:25`). Kho là Atlas free 0,5 GB dùng chung với phần chat ([nguồn](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/)). Ước tính bằng phép nhân, chưa đo: 100 sinh viên × 3 bài nộp khác nhau mỗi ngày × 30–50 kB ≈ 10–15 MB mỗi ngày cho một bài tập đông người nộp. Theo dõi dung lượng trên trang cluster của Atlas; quy tắc lưu giữ dự kiến làm ở M6. Dẫn chứng trong code: bản thiết kế mục 6.7.
- Thời gian đo phụ thuộc máy và tải.
- Mọi số ở đây đo trên arm64. Trên amd64 (`ubuntu-24.04` của GitHub) chưa có số: ASan có khởi động được không, thời gian của `procfd-flood`, `include-dev-zero`, `template-bomb` (chưa kiểm chứng). Job CI `sandbox` in bảng bốn số này ở bước "Show amd64 timings near the limits" và ở trang tóm tắt của lần chạy; đọc sau lần đẩy đầu tiên (O6).
