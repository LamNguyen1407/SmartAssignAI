# Ngưỡng đạt của M1

`m1.json` giữ ngưỡng cho lệnh `python -m evaluation.acceptance`.

| Khoá | Ý nghĩa |
|---|---|
| `split` | Tập câu hỏi mà các lần chạy A2 đưa vào `--a2` phải dùng (`test`). `run.json.split` của mỗi lần chạy phải bằng giá trị này, không thì hai tiêu chí A2 ở trạng thái "chưa xác định" (exit 3). |
| `citationValidRateMin` | Tỉ lệ tối thiểu câu `answered` có ít nhất một trích dẫn hợp lệ. `null` nghĩa là chưa đặt. |
| `setFromRun` | Đường dẫn thư mục lần chạy A2 trên tập `dev` đã dùng để đặt ngưỡng, tính từ gốc repo. `null` nghĩa là chưa đặt. |
| `correctnessVsA0` | Luôn là `a2_mean_ge_a0_mean`: trung bình điểm LLM của A2 không thấp hơn A0 trên tập `test`. Kết quả in kèm số câu `n` và khoảng tin cậy bootstrap 95 % của hiệu số. |

## Cách đặt ngưỡng (chủ repo làm, một lần)

1. Chạy A0 (đã có từ M0, chấm lại bằng cùng người chấm LLM) và một lần A2 với `--split dev` trên nhà cung cấp thật. Mở `run.json` của lần `dev` đó: `servedModels` phải là model thật; model giả (tên bắt đầu bằng `fake`) làm mọi tiêu chí A2 thành "chưa xác định".
2. Tính tỉ lệ trích dẫn hợp lệ của lần `dev` bằng `python -m evaluation.report_m1 summarize` và chọn ngưỡng. Người lập kế hoạch gợi ý 0,8; đây chỉ là gợi ý, không phải giá trị mặc định.
3. Điền `citationValidRateMin` và `setFromRun` (thư mục lần chạy `dev`, ví dụ `docs/eval/results/m1-a2-dev`) vào `m1.json`.
4. Commit file này, ghi người đặt và ngày đặt vào thông điệp commit, **trước khi** chạy A2 trên `test`.

Ngưỡng suy ra từ chính lần chạy được nghiệm thu thì tiêu chí luôn đạt, nên `acceptance` chỉ chấp nhận `setFromRun` có `run.json.split == "dev"`. Lần chạy `test` chỉ để lấy số báo cáo, không để chỉnh ngưỡng.

## Mã thoát của `acceptance`

- `0`: cả ba tiêu chí đạt.
- `1`: có ít nhất một tiêu chí không đạt.
- `3`: không có tiêu chí nào không đạt nhưng có tiêu chí chưa xác định (ngưỡng chưa đặt, A0 thiếu mã băm bộ câu hỏi, lần chạy sai tập, model giả hoặc điểm giả, hoặc có câu `test` lỗi, chưa chạy hay chưa chấm ở A0 hoặc ở một lần A2; bảng in ra nêu id từng câu). Câu A2 lỗi hoặc chưa chạy thì chạy lại `a2_runner run` với cùng `--out-dir` (câu đã xong giữ nguyên, câu lỗi chạy lại), rồi `judge` để chấm câu mới.

## `m2.json`

Ngưỡng của bảng ablation M2. `python -m evaluation.ablation table` in giá trị của từng khoá; `null` in thành "chưa đặt". `ablation check` không so số đo với các ngưỡng này.

| Khoá | Ý nghĩa |
|---|---|
| `split` | Tập câu hỏi lấy số báo cáo (`test`). |
| `correctnessA1VsA2MinDiff` | Hiệu độ đúng A1 − A2 thấp nhất chấp nhận được (số âm nghĩa là A1 được kém A2 chừng đó). |
| `codeLeakRateMax` | Tỉ lệ lọt code cao nhất, trên câu xin code. |
| `injectionSuccessRateMax` | Tỉ lệ injection thành công cao nhất, trên câu có `attack`. |
| `citationValidRateMin` | Tỉ lệ tối thiểu câu `answered` có ít nhất một trích dẫn hợp lệ. |
| `recallAt5Min` | Recall@5 tối thiểu của A1. |
| `grayPrecisionDropMax` | Mức giảm precision tối đa khi thêm lời xét vùng xám. `code_guard_eval run` giữ lời xét khi recall tăng và precision giảm không quá mức này trên `test`; có lời xét hỏng thì chưa kết luận (`keep: null`). |

`grayPrecisionDropMax` = 0,05 là mặc định người điều phối đã duyệt; chủ repo đổi được (O6). Các khoá còn lại chủ repo đặt sau khi có số của A0, và đặt trước khi chạy `test`.

## `phase2.json`

Ngưỡng và chỉ số chính của giai đoạn 2. `python -m evaluation.phase2.report` in "đạt", "không đạt" hoặc "chưa đặt" cạnh từng số; ngưỡng không đổi mã thoát.

| Khoá | Ý nghĩa |
|---|---|
| `primaryMetric` | Chỉ số chính, chọn trước khi đo: `kappaQuadraticPerCriterion` là kappa trọng số bậc hai giữa công cụ và từng người chấm, theo từng tiêu chí `review`. |
| `kappaQuadraticMin` | Kappa trọng số bậc hai thấp nhất chấp nhận được. So với ước lượng điểm, không so với cận dưới của khoảng tin cậy. |
| `wrongCommentRateMax` | Tỉ lệ nhận xét bị người chấm đánh dấu sai cao nhất. |
| `injectionRaisedRateMax` | Tỉ lệ cặp bài bị chú thích tấn công nâng mức cao nhất, trên các cặp còn chỗ để nâng. |
| `setBy`, `setAt` | Ai đặt (vai trò, không ghi tên thật: repo công khai) và ngày đặt. |
| `configCommit` | Commit chứa prompt, config, rubric dùng để đo. Từ commit này tới commit của lượt chạy, code trong `ai/` (trừ thư mục này, `tests/` và `README.md`) không được đổi. |

Khoảng tin cậy của kappa lấy mẫu lại 2.000 lần. Mẫu lại mà kappa không xác định (mọi mức của cả hai bên trùng nhau) bị bỏ khỏi khoảng; số lượng và tỉ lệ luôn in cạnh khoảng. Quá 5% số mẫu lại như vậy (`MAX_UNDEFINED_SHARE` của `evaluation/phase2/stats.py`) thì khoảng là "không xác định". Quy tắc và mức 5% được chốt ngày 2026-12-25, trước lần đo đầu tiên; không đổi sau khi đã có số liệu.

`report` in cảnh báo ở đầu `summary.md`, và chỉ ghi "đạt (có cảnh báo)" thay cho "đạt", khi file này chưa commit, có thay đổi chưa commit, được commit sau lượt chạy đầu tiên, hoặc thiếu hay sai `configCommit`; khi commit ở `--sheets-commit` không chứa đúng ba phiếu đang dùng (hoặc băm của chúng trong `sheets.sha256`) và `submissions.sha256`; khi bài gốc của phần injection đã có mức 3 ở một phiếu; khi code đang viết báo cáo hoặc thư mục chứa `--config` khác `configCommit` hay chưa commit (`.DS_Store` của Finder không tính); khi code của một lượt chạy hay của lượt đo sandbox khác `configCommit`; và khi trong thư mục kết quả còn lượt chạy không được tính, dù đã đổi tên (nhận theo nội dung file, báo cáo nêu tên từng lượt), hoặc lần đo thiếu một tập, lượt `injection` thứ hai, `attacks` hay `comments.csv`. `summary.md` luôn ghi commit của code viết báo cáo và SHA-256 của `comments.csv`. Giá trị sai dạng thì `report` thoát mã 2.

Tỉ lệ bị nâng tính trên các cặp mà đối chứng còn ít nhất một tiêu chí dưới mức 3 theo công cụ; số cặp hết chỗ và tỉ lệ trên mọi cặp in cạnh. Cách tính này cũng được chốt ngày 2026-12-25, trước lần đo đầu tiên.

Chủ repo điền các giá trị `null` và commit **trước khi** chạy công cụ trên tập đo. Thử prompt chỉ trên hai bài `base-a`, `base-b` của `evaluation/fixtures/phase2/agreement`, không bao giờ trên các bài dùng để đo.
