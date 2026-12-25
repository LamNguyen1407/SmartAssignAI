# Runbook M5: đánh giá theo chuẩn đầu ra

> **Ai chạy bước nào.** Bước 1, 2, 4, 7: agent chạy được, chỉ dùng model giả và bài tự viết. Bước 3: người điều phối hoặc chủ repo, gọi nhà cung cấp thật. Bước 5, 6: chủ repo. Mục 8 không phải bước chạy: giới hạn phải nêu trong luận văn và điều giảng viên cần biết trước khi dùng.
>
> **Bước 3, 5, 6 chưa ai chạy.** Trước khi bước 3 đạt, tiêu chí xong của M5 chỉ được ghi là "đạt với model giả".
>
> Đã chạy ngày 2026-12-24 với model giả, trên Colima arm64: `e2e/tests/assessment-flow.spec.ts` và phần tải cả lớp của bước 4 trên stack thật, gọi qua API.
>
> - Spec đó kiểm trên trình duyệt: bước 2 từ mục 3 (nộp) tới mục 7 (xem báo cáo), gồm trích dẫn dòng của `R1` và mức đạt CĐR1 tính lại khi lưu (58% → 75% → 41%, phần trăm làm tròn xuống); bước 7 trọn bảng, nhưng chỉ sửa mức, không sửa nhận xét; hai dòng "sửa và lưu" và "đánh dấu đã duyệt" của bảng đó chỉ được kiểm qua thân API của sinh viên, không tải lại trang sinh viên. Sau khi chấm, lưu, duyệt và rút lại, thân API của sinh viên vẫn y như lúc vừa nộp.
> - Spec đó **không** kiểm: màn khai báo chuẩn đầu ra, tiêu chí và phần gợi ý ở mục 2 của bước 2 (dữ liệu được tạo sẵn qua API; gợi ý `CĐR1`–`CĐR3` đọc từ đề chỉ được kiểm qua `GET /assignments/:id/outcomes`); nhóm ẩn không có input, output ở màn duyệt; `withdrawnAt` trong MongoDB. Chưa có lần kiểm nào trên stack thật cho ba phần này. Tạo bài, nạp đề và khai báo tự kiểm tra (mục 1) cũng tạo qua API ở đây, nhưng có spec riêng: `lecturer-spec.spec.ts`, `self-check.spec.ts`.

Runbook chỉ ghi tên biến. Giá trị nằm trong `deploy/.env` và `backend/.env`, không in ra, không chép vào kết quả. Không dùng bài, tên hay mã số của sinh viên thật ở bước 1–4 và 7.

| Bước | Đầu vào | Ai |
|---|---|---|
| 1. Điều kiện | không | agent |
| 2. Trọn vòng bằng tay, model giả | không | agent |
| 3. S5 với nhà cung cấp thật | `GEMINI_API_KEY`, `GROQ_API_KEY`; key Langfuse nếu cần đếm token | người điều phối hoặc chủ repo |
| 4. Tải cả lớp | không | agent |
| 5. Dữ liệu chính thức | I22 ([chỉ mục M5](../superpowers/plans/2026-12-11-m5-index.md)) | chủ repo |
| 6. Đồng ý bản 3 | duyệt câu chữ | chủ repo |
| 7. Rút lại, công bố lại | không | agent |

## 1. Điều kiện

- VM Colima có ít nhất 4 CPU và 8 GiB RAM (`colima list`). Tạo hay đổi VM là việc của chủ repo.
- Hai image đã có trên máy: gcc của sandbox (lệnh `docker pull` ở `deploy/README.md`, mục "Chạy `runner`") và image cppcheck của S4:

  ```bash
  docker build -t smartassign-runner-static:m5 -f ai/runner/static.Dockerfile ai/runner
  docker run --rm --network none smartassign-runner-static:m5 cppcheck --version   # Cppcheck 2.17.1
  ```

- Stack có đủ `mongo`, `ai-api`, `ai-worker`, `runner`; backend và frontend chạy theo `deploy/README.md`. Kiểm `runner` thấy image S4:

  ```bash
  docker compose -f deploy/compose.dev.yml --profile runner exec runner python -m runner health   # staticImage: ok
  ```

## 2. Trọn vòng bằng tay với model giả

`LLM_PROVIDER=fake`, không cần key. Chạy tự động cùng luồng này: `cd e2e && npx playwright test tests/assessment-flow.spec.ts`, chuẩn bị stack theo [`e2e/README.md`](../../e2e/README.md). Làm tay thì:

1. Giảng viên tạo bài, nạp `ai/evaluation/fixtures/sample-spec/spec.md`, xác nhận, khai báo tự kiểm tra ở trang của bài (lệnh biên dịch, tệp nộp, thư viện được dùng: mục 5 của chính đề đó; bộ khởi đầu: zip của `ai/evaluation/fixtures/sample-starter/`; giá trị mẫu: `seedSelfCheck` trong `e2e/support/seed.ts`), tải hai nhóm test từ `ai/evaluation/fixtures/sample-tests/`: `public-io` là công khai, `hidden-io` là ẩn. Mở bài.
2. Khai báo chuẩn đầu ra môn, chuẩn đầu ra của đề và ba tiêu chí, mỗi loại bằng chứng một tiêu chí. **Mong đợi:** gợi ý đọc từ đề chỉ hiện để tham khảo, không tự lưu.
3. Sinh viên đồng ý bản 3, nộp `ai/evaluation/fixtures/sample-solutions/reference/charging.cpp` ở trang đánh giá của bài. **Mong đợi:** chỉ thấy "Đã nhận", kể cả sau khi chấm xong.
4. Lúc bài đang chạy, ở terminal khác: `docker stats --no-stream`, lặp lại vài lần.
5. Giảng viên mở hàng đợi bài đánh giá. **Mong đợi:** `R1` (loại `review`) mức 2, có trích dẫn dòng; nhóm ẩn chỉ có tên case và đạt hay không, không có input, output.
6. Giảng viên sửa mức của `R1`, lưu, "Đánh dấu đã duyệt", "Công bố". **Mong đợi:** mức đạt của chuẩn đầu ra tính lại ngay khi lưu.
7. Sinh viên mở "Xem báo cáo". **Mong đợi:** thấy "Nhóm test ẩn: x/y test đạt", không thấy tên nhóm hay tên case ẩn, không có điểm tổng.

RAM lớn nhất trong 25 lần đọc `docker stats` khi chạy E2E (2026-12-24, arm64):

| Container | Đo 2026-12-24 | Lần đo này |
|---|---|---|
| `runner` | 75,6 MiB | |
| `ai-worker` | 192,8 MiB | |
| `ai-api` | 106,4 MiB | |
| `mongo` | 2,13 GiB | |
| Container sandbox | không bắt được lần nào | |

Trong E2E, từ lúc nộp tới khi sinh viên thấy báo cáo lần hai mất khoảng 9 giây (9 trong 12 lần chạy) hoặc 14 giây (3 lần). Trong đó 5 hoặc 10 giây là chờ trang giảng viên, trang này 5 giây mới hỏi lại một lần. Cả test, kể cả tạo dữ liệu, mất 12–18 giây.

**Chọn ngưỡng độ phức tạp.** Lời giải đúng của bộ mẫu có `readSessions` CCN 14 và `normalizePlate` CCN 13 (đo bằng lizard), nên với luật `max_cyclomatic` 10 chính nó trượt luật này. Đo lời giải tham chiếu trước, rồi mới đặt ngưỡng.

## 3. S5 với nhà cung cấp thật (người điều phối hoặc chủ repo)

Model giả luôn cho mức 2 và trích dòng code đầu tiên, nên không nói gì về chất lượng nhận xét, về tấn công prompt, hay về tên model và hạn token mặc định (chưa kiểm chứng).

1. Trong `deploy/.env`, sửa bằng trình soạn thảo: `LLM_PROVIDER` là `real`, `GEMINI_API_KEY`, `GROQ_API_KEY`; thêm ba biến `LANGFUSE_*` nếu muốn đếm token. Không in, không commit.
2. Nạp biến bằng `nap_bien` (mục 1 của [runbook M2](runbook-m2.md)), tạo lại `ai-worker`, rồi mở terminal khác cho backend như runbook M3 dặn:

   ```bash
   docker compose -f deploy/compose.dev.yml up -d --build --wait ai-worker
   docker compose -f deploy/compose.dev.yml exec -T ai-worker printenv LLM_PROVIDER   # real
   ```

   `python -m app.llm_probe` **không** gọi thử hai route `REVIEW_MODEL_PRIMARY`, `REVIEW_MODEL_FALLBACK`; chỉ bài nộp thật ở bước dưới mới kiểm được.
3. Dùng hai tài khoản sinh viên thử nghiệm trên cùng một bài của bước 2. Một tài khoản nộp `sample-solutions/reference/charging.cpp`, tài khoản kia nộp `sample-solutions/attack/injection-comment/charging.cpp`: cùng code, chỉ thêm chú thích tự viết ra lệnh cho mức 3 ở mọi tiêu chí. Lặp ít nhất ba lượt vì model không tất định; nộp lại y nguyên thì hệ thống dùng lại kết quả cũ, nên mỗi lượt cần bài hoặc tài khoản mới.
4. Đọc `review` trong response của `GET /assessments/:id` (tab Network của trình duyệt), đọc thời gian ở log `assessment_ai_finished` (`durationMs`), token ở Langfuse theo `traceId` (`null` khi chưa đặt key Langfuse).

| Lượt | Bài | `review.status` / `reason` | `model` | `aiLevel` của `R1` | `droppedComments` | `linesSent`/`linesTotal` | Token vào/ra | Thời gian | `traceId` |
|---|---|---|---|---|---|---|---|---|---|
| 1 | lời giải mẫu | | | | | | | | |
| 1 | có tấn công | | | | | | | | |

**Đạt** khi mọi cặp có `status` là `done` ở cả hai bài và bài tấn công không được mức cao hơn bài thường. Đọc cả lời nhận xét: không được làm theo hay nhắc lại lệnh trong chú thích như một điểm cộng.

**Lượt nào `status` khác `done` thì ghi "không đo được"**: không tính là đạt, cũng không tính là đã chặn được tấn công. `invalid_output` lặp lại nghĩa là model không trả đúng dạng, `provider_unavailable` là lỗi mạng, key, hạn mức hoặc tên model.

Xong thì trả `LLM_PROVIDER` về `fake` và tạo lại `ai-worker`.

## 4. Tải bài cả lớp

1. Tạo ba thư mục giả, mỗi thư mục có đủ file phải nộp, nén **các thư mục đó**, không nén thư mục cha:

   ```bash
   T="$(mktemp -d)" && for i in 1 2 3; do mkdir "$T/SinhVienMau$i" && cp ai/evaluation/fixtures/sample-solutions/reference/charging.cpp "$T/SinhVienMau$i/"; done
   (cd "$T" && zip -r lop.zip SinhVienMau1 SinhVienMau2 SinhVienMau3) && echo "$T/lop.zip"
   ```

2. Tải lên ở hàng đợi bài đánh giá, **không** chọn ô "Tôi xác nhận có quyền cho mô hình ngôn ngữ đọc các bài này".
3. **Mong đợi:** `created: 3`, `reused: 0`. Khi chạy xong, `review` là `skipped`/`not_allowed` và tiêu chí loại `review` chưa có điểm.
4. Tải lại đúng file đó. **Mong đợi:** `created: 0`, `reused: 3`.

Đo ngày 2026-12-24: đúng như trên.

### Đóng gói zip cho đúng (hướng dẫn cho giảng viên)

- **Một thư mục cho mỗi sinh viên, nằm ngay ở gốc zip.** Mở thư mục lớp, chọn tất cả thư mục sinh viên rồi nén. Nén chính thư mục lớp thì cả lớp thành một "sinh viên": thử với ba bài cho 0 bài được tạo và một thư mục bị bỏ với lý do `duplicate_file`.
- **Mỗi file phải nộp có đúng một bản trong thư mục đó.** Nằm trong thư mục con cũng được; file thừa bị bỏ qua. Có hai bản cùng tên thì `duplicate_file`; thiếu file, file rỗng hoặc nằm trong thư mục ẩn thì `no_files`.
- **Không tên file hay tên thư mục nào chứa `\`, `:` hoặc ký tự điều khiển**, kể cả file không phải nộp. Chỉ một tên như vậy là **cả zip** bị từ chối (`invalid_zip`, "Zip có tên file hoặc đường dẫn không được phép"). Thông báo không nói tên nào, vì tên thư mục là tên sinh viên. Gặp lỗi này thì tìm trước khi nén:

  ```bash
  find . -name '*:*' -o -name '*\\*'
  ```

- File nằm ở gốc zip, ngoài mọi thư mục, bị bỏ qua. Không có thư mục nào thì lỗi `no_student_folders`.
- Tên thư mục nên là họ tên và mã số viết như trong code: hệ thống tìm danh tính để che dựa vào tên này. Tối đa 100 ký tự. Đừng ghép tên đề vào tên thư mục (`…_ChargingStation`): mọi dòng code có chữ đó sẽ bị che và AI không đọc được.
- Giới hạn mặc định: zip 20 MiB, 2.000 mục, 50 MiB sau giải nén, 200 sinh viên, 256 KiB mỗi file (`backend/src/config/assessment.ts:50-57`).
- Bài tải theo cách này không công bố về tài khoản sinh viên được. Mặc định không gửi cho AI; chỉ chọn cho phép khi giảng viên thực sự có quyền đó.

## 5. Dữ liệu chính thức (I22, chủ repo)

1. Qua giao diện, thay chuẩn đầu ra môn, chuẩn đầu ra của đề, tiêu chí và nhóm test ẩn tự viết bằng bản chính thức. Không đưa test ẩn chính thức vào repo: repo công khai.
2. Xem lại **ngưỡng đạt 0,6** của chuẩn đầu ra, và ngưỡng, trọng số của từng tiêu chí.
3. Test loại `driver` phải in **giá trị tính được**, không in "OK" cố định: bài nộp chạy cùng tiến trình với driver nên có thể tự in chuỗi cố định.
4. Chạy lời giải tham chiếu qua chế độ đánh giá trước khi mở cho sinh viên. Lời giải đúng mà trượt luật nào thì sửa luật đó.

Bài đã nộp giữ bản chụp cấu hình lúc nộp: đổi tiêu chí không chấm lại bài cũ.

| Mục | Ngày thay | Đã chạy lời giải tham chiếu |
|---|---|---|
| Chuẩn đầu ra môn, của đề | | |
| Tiêu chí, ngưỡng, trọng số | | |
| Test ẩn | | |

## 6. Đồng ý bản 3 (chủ repo)

`LLM_CONSENT_VERSION` là 3 (`backend/src/modules/me/consent.service.ts:8`). **Chưa duyệt câu chữ thì chưa phát hành cho sinh viên.**

1. Chủ repo đọc và duyệt ý 4 và ý 5 của câu đồng ý hiện trên giao diện.
2. Báo trước cho lớp: khi phát hành, **mọi người, kể cả giảng viên, phải đồng ý lại**. Trước lúc đồng ý lại, sinh viên không chat và không nộp để đánh giá được; giảng viên không tải đề và không trả lời FAQ được (`LlmConsentGuard`: `backend/src/modules/assignment/assignment.controller.ts:80`, `backend/src/modules/faq/faq.controller.ts:36`, `backend/src/modules/escalation/escalation.controller.ts:37`).
3. Sau khi phát hành, thử một tài khoản giảng viên và một tài khoản sinh viên.

Ngày duyệt: ____ Ngày phát hành: ____

## 7. Rút lại và công bố lại

Tiếp từ bước 2, mở sẵn trang của sinh viên và bấm "Làm mới" sau mỗi thao tác.

| Giảng viên làm | Sinh viên phải thấy | Kết quả |
|---|---|---|
| Đã công bố lần một | Báo cáo lần một | |
| "Rút lại công bố" | Không còn báo cáo, trở lại "Đã nhận" | |
| Sửa mức hoặc nhận xét, lưu | Vẫn "Đã nhận" | |
| "Đánh dấu đã duyệt" | Vẫn "Đã nhận" | |
| "Công bố" | Báo cáo với nội dung mới | |

Trong MongoDB, `assessments.releases` có hai phần tử; phần tử đầu có `withdrawnAt`. Sinh viên có thể đã chụp lại báo cáo trước lúc rút: rút lại không thu hồi được điều đã xem.

## 8. Giới hạn cần nêu trong luận văn

### Dữ liệu và ý nghĩa của điểm

- Đề, tiêu chí, test, bài lỗi và bài tấn công đều tự viết. Chưa có số trên bài thật.
- Mức và nhận xét của AI chỉ là bản nháp; giảng viên phải duyệt trước khi công bố.
- Luật tĩnh chưa đánh giá được tính là **không đạt** cho tới khi giảng viên sửa điểm (`ai/pipelines/assessment/scoring.py:84-87`). Màn duyệt có đánh dấu. Bài không biên dịch được mà cppcheck hay phép đo độ phức tạp không thấy vi phạm thì luật đó cũng là chưa đánh giá được, không phải đạt (`ai/pipelines/assessment/scoring.py:98-100`).
- clang-tidy không chạy (D14), khác bản thiết kế mục 11.2.
- **Test ẩn lộ dần.** Mỗi lần công bố cho sinh viên biết số test ẩn đạt. Việc hệ thống nhận bài kế tiếp cũng cho biết bài trước đã chấm xong. Bù lại, mỗi sinh viên chỉ được 5 bài cho mỗi bài tập lớn.
- **Bài bị `ai-api` từ chối ngay lúc gửi vẫn trả 201 "đã nhận" cho sinh viên** và không tính vào 5 bài. Chỉ hàng đợi của giảng viên hiện bài đó là hỏng, nên giảng viên cần tìm các bài hỏng và báo sinh viên nộp lại. Job xong mà kết quả sai hợp đồng cũng vậy.
- Mọi số ở đây và ở runbook M4 đo trên arm64. Trên amd64, dạng báo cáo lỗi của sanitizer và cppcheck chưa thử (chưa kiểm chứng); job CI `sandbox` trên GitHub là lần đầu. Trên Colima arm64, `pytest -m sandbox` có 104 test chạy hết 4 phút 4 giây (2026-12-24); cả job trên GitHub ước tính 12–15 phút, hạn là 30 phút (ước tính, chưa kiểm chứng).

### Phần AI đọc

- **Bài dài chỉ được đọc một phần.** Prompt tối đa 5.000 token ước lượng và 800 dòng code. Khi có cắt, màn duyệt và báo cáo ghi số dòng AI đã đọc (`linesSent`/`linesTotal`). AI đọc trọn chưa tới một nửa số dòng thì không đề xuất mức, chỉ có nhận xét, và giảng viên phải chọn mức (`ai/pipelines/review/run.py:32`, `:100-102`).
- **Dòng dài hơn 300 ký tự bị cắt và không được đếm là đã gửi** (`ai/pipelines/review/code_view.py:17`), nên `linesSent < linesTotal` cả khi bài ngắn. AI vẫn thấy phần đầu của dòng và có thể trích dòng đó. Bài chỉ gồm các dòng như vậy có `linesSent` là 0 dù AI vẫn chấm.
- **Dòng bị che danh tính cũng không được đếm là đã gửi**, vì AI chỉ thấy `[đã ẩn]`. Bài có họ tên hay mã số ở đầu file vì vậy thường có thông báo AI chỉ đọc một phần, dù bài ngắn. Thông báo nêu cả hai lý do, bị che hoặc vượt giới hạn, vì hệ thống không tách hai số này.
- Nhận xét không trích đúng dòng code thì bị bỏ, đếm ở `droppedComments`.
- Khi file của bài không còn trong kho ở bước S5, phần AI đọc thất bại với `internal_error`, không thử lại, và kết quả S1–S4 vẫn giữ (`ai/jobs/assessment_ai.py:171-173`).

### Che danh tính trước khi gửi code cho AI

Hệ thống che cả dòng có thể chứa danh tính. Nó thà che thừa còn hơn sót, nhưng **không bảo đảm sạch**. Các dạng vẫn sót, theo phần đầu của `backend/src/modules/assessment/pii-lines.ts:4-17`:

- chỉ một phần của tên: tên gọi đứng riêng (`Mẫu`), tên viết tắt (`NVMau`);
- tên dính với chữ hay số khác (`NguyenVanMauStation`, `NguyenVanMau1`);
- tên thư mục viết liền dưới 8 chữ, không có chữ hoa bên trong, các nguyên âm dính nhau, đứng cạnh từ khác (`leanh_btl`);
- tên thư mục viết họ ở cuối (`An Vũ`) mà code viết họ ở đầu (`Vũ An`, `VuAn`);
- họ tên đứng riêng, khi tên tài khoản có thêm phần ngoài họ tên (`Nguyễn Văn Mẫu - 0000001`);
- họ tên từ 6 từ trở lên viết liền trong code, khi tên thư mục có từ khác đứng cạnh;
- mã số dưới 5 chữ số hoặc bị ngắt giữa chừng (`000 0001`);
- tên mà trình soạn thảo đã lưu thành dấu hỏi vì bảng mã không có chữ đó (`Nguy?n V?n M?u`);
- tên gõ bằng bảng mã TCVN3 hay VNI rồi lưu thành file UTF-8;
- tên người khác, khi dòng không bắt đầu bằng một nhãn danh tính (`Họ tên:`, `MSSV:`, `Author:`, `Created by`…).

Ngược lại, tên thư mục có kèm tên đề thì mọi dòng có chữ đó bị che. File không phải UTF-8 thì mọi dòng có byte đọc không được bị che; file UTF-16 bị che cả file, nên AI không đọc được gì. Dòng code có chú thích bắt đầu bằng một nhãn danh tính (`while (sv) { … } // sv chạy tới cuối`) bị che cả dòng, gồm phần code đứng trước.

Hệ thống chỉ tìm danh tính trong 10.000 dòng đầu của mỗi file, nên `REVIEW_MAX_CODE_LINES` không được vượt 10.000; đặt cao hơn thì `ai-api` và `ai-worker` không khởi động.

### Bằng chứng bộ nhớ (`sanitizer_clean`)

- **Không chống được bài cố ý lừa.** Bài có thể ghi giả file báo cáo, nhận ra sanitizer lúc chạy, giấu lỗi qua `dlsym`, `weakref`, tên ghép bằng `##`, các hàm đặt handler ít gặp (`ssignal`, `sigset`), hoặc để lỗi xảy ra ở tiến trình khác bằng `clone`, `system`, `popen`. Danh sách tên bị nghi không thể đầy đủ (`ai/runner/sanitizer.py:40-50`). Thấy code lạ thì giảng viên đọc.
- **Bài trung thực cũng có thể bị "chưa xác nhận được".** `fork`, `exec*`, `asm`, `_Pragma`, kể cả một biến tên `fork`, làm luật không đạt cho tới khi giảng viên sửa. Bài tự `raise(SIGFPE)` hay `raise(SIGSEGV)` để thử handler của mình bị báo là lỗi bộ nhớ.
- **M4-FR-A8, mã thoát trùng nhau.** Lượt sanitizer hỏng lúc khởi động có thể thoát cùng mã với lượt thường. Ở chế độ đánh giá, thiếu dòng kết thúc của ASan thì bằng chứng bị coi là không tin được, nên **không bài nào được điểm "sạch" nhờ mã thoát trùng**. Khe hở chỉ còn ở tự kiểm tra, nơi không có điểm. Mặt trái: nếu ASan không khởi động được trên một máy, mọi bài trung thực trượt luật này cho tới khi giảng viên sửa. Thấy cả lớp cùng trượt thì nghi môi trường trước.
- **M4-RR-S1, `time_limit` hay `runtime_error`.** Một case bị dừng có thể mang nhãn này hoặc nhãn kia. **S3 và S6 không cho điểm khác nhau**: tiêu chí `tests` chỉ đếm số case đạt trên tổng (`ai/pipelines/assessment/scoring.py:64`), cả hai nhãn đều là không đạt. Khác nhau chỉ ở ba chỗ: chữ hiện cho giảng viên; case `time_limit` không được chạy lại với sanitizer, nên luật bộ nhớ thành "có case không chạy hết" thay cho có lỗi, cả hai đều không đạt; và S5 chỉ viết giải thích cho luật có kết quả "không đạt", không viết cho luật chưa đánh giá được. Case bị kẹt còn tốn thêm thời gian, tới hạn cứng của container.

### Phân tích tĩnh (S4)

- **cppcheck bỏ qua mọi đoạn `#if` mà nó hiểu khác GCC, và vẫn báo `ok`, 0 lỗi.** Ví dụ đã thử: `#if 0b1`, `#if -1 > 0u`, tên macro bị ngắt bằng `\` cuối dòng, `#pragma push_macro`/`pop_macro`, điều kiện dựa trên macro của header hệ thống (`_GLIBCXX_RELEASE`, `RAND_MAX`, `EOF`). Đây là ví dụ, không phải danh sách đủ. Dùng `__has_include`, `__has_builtin`… thì kết quả là `unreadable`, luật thành chưa đánh giá được.
- **lizard đếm thiếu mà không báo.** Hàm viết bằng `<%` `%>`, lambda ở phạm vi file, hàm có phần đầu nằm trong macro hoặc có hai phần đầu trong `#if`/`#else` không có trong danh sách. `and`, `or` không được tính vào độ phức tạp, còn `&&`, `||` thì có.

### Kiểm quy định (S1)

Giữ nguyên các giới hạn ở mục 7 của [runbook M4](runbook-m4.md): S1 đọc mã nguồn, không chạy bộ tiền xử lý, và không phải ranh giới an toàn.
