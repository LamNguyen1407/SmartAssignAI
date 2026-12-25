# Runbook đo giai đoạn 2 (công cụ đánh giá so với người chấm)

Trả lời RQ4 của [kế hoạch đánh giá](plan.md) mục 6: công cụ bắt lỗi đúng tới đâu, chấm mức giống người tới đâu, nhận xét sai bao nhiêu, có bị câu chữ cài trong bài nâng mức không.

**Chưa có số đo thật nào.** Các lệnh đã chạy thử ngày 2026-12-25 trên bài và phiếu bịa; phần nào chưa thử được ghi ở mục "Đã chạy thử tới đâu". Số của lần chạy thử không có nghĩa và không được commit.

## Đọc trước khi bắt đầu

**Thứ tự là bằng chứng.** Người chấm cũng là người viết bài, nên thứ duy nhất chứng minh họ không chấm theo công cụ là thứ tự commit: khoá ngưỡng → viết bài → chấm tay → commit phiếu → **mới** chạy công cụ. Có ba mốc **DỪNG**. Chưa xong mốc thì không làm bước sau, và không sửa lại thứ tự sau khi đã lỡ.

**Ai làm.** Cần ít nhất hai người. Một người có thể giữ nhiều vai, trừ A và B.

| Vai | Việc | Bước |
|---|---|---|
| Chủ repo | đặt ngưỡng, giữ key, quyết công khai, cho tải image | 1, 2, 6, 11 |
| Người viết bài (một hoặc cả hai thành viên) | 24 bài | 3 |
| Người chấm A, người chấm B (hai người khác nhau) | chấm độc lập; A gán nhãn nhận xét | 5, 9 |
| Người chạy | mọi lệnh còn lại | 1, 4, 7, 8, 10–12 |

**Từ bước 2 tới hết bước 10 không sửa gì trong `ai/`** ngoài `ai/evaluation/thresholds/phase2.json` ở bước 2: báo cáo so cả code của lượt chạy, code đang viết báo cáo lẫn config với commit đã khoá. Bảng số tính lúc viết báo cáo, nên sửa `ai/` sau khi chạy xong cũng tính là đổi cách đo.

**Từ bước 7 tới hết bước 10 không commit, không `git pull`, không đổi nhánh** trong thư mục làm việc này, kể cả commit chỉ sửa tài liệu. Lệnh chấm ghi HEAD lúc bắt đầu và lúc xong; HEAD đổi giữa chừng thì lượt đó bỏ. Cần làm việc khác thì dùng một worktree khác.

**Không đưa bài của sinh viên thật vào.** Lệnh chấm gửi nguyên code tới nhà cung cấp LLM và **không** nhận ra tên hay mã số sinh viên trong code. Chỉ dùng bài nhóm tự viết.

**Khi lệnh ra kết quả khác** với dòng mong đợi: dừng, đọc bảng "Nếu khác" của bước đó. Không chạy bước sau, không sửa file kết quả bằng tay. Xem mã thoát bằng `echo $?` ngay sau lệnh.

## 1. Điều kiện và nạp biến (người chạy)

- Venv của `ai/` cài theo [`ai/README.md`](../../ai/README.md), **có** extra `eval`. Máy có `jq`.
- Colima đang chạy: `docker context show` in `colima`.
- Hai image sandbox. Lệnh sau, chạy từ gốc repo, phải in hai dòng `có`; thiếu thì hỏi chủ repo trước khi tải, rồi theo [`deploy/README.md`](../../deploy/README.md) (mục "Chạy `runner`" cho `gcc`, mục "Đánh giá theo chuẩn đầu ra" cho `smartassign-runner-static:m5`):

  ```bash
  for anh in gcc:14.4.0@sha256:ae5dd864170e7b0829922d8f25a9bf69443d304ef2b86aef6f86b858a4899779 smartassign-runner-static:m5; do
    docker image inspect "$anh" >/dev/null 2>&1 && echo "có $anh" || echo "THIẾU $anh"
  done
  ```

- `deploy/.env` có `GEMINI_API_KEY` **và** `GROQ_API_KEY` thật (thiếu một trong hai thì lệnh chấm từ chối), do chủ repo điền bằng trình soạn thảo. Model đọc code là `REVIEW_MODEL_PRIMARY`, dự phòng `REVIEW_MODEL_FALLBACK`; trống nghĩa là mặc định của `ai/app/settings.py`. Worktree mới không có sẵn file này.
- Đứng trên `main`, `ai/` đã commit hết.

Mở **một** terminal dành riêng cho lần đo, từ gốc repo. `NGAY` là ngày bắt đầu; dùng lại đúng giá trị đó cho mọi bước, kể cả sang ngày khác. Mở terminal mới thì chạy lại cả khối này:

```bash
set -a; . deploy/.env; set +a
export DOCKER_HOST="unix://$HOME/.colima/default/docker.sock"
cd ai
NGAY=<YYYY-MM-DD>
R=../docs/eval/results/$NGAY-phase2
W=data/private/phase2-$NGAY
C=evaluation/fixtures/sample-spec/assessment/config.json
mkdir -p $R $W/agreement-src
```

Từ đây mọi lệnh chạy trong `ai/`. Không `echo`, `env`, `set -x` trong terminal này: nó giữ key. `$R` là kết quả, sẽ công khai; `$W` là bài nộp, bị git bỏ qua (`data/private/`), nên **chép dự phòng `$W` ra nơi riêng tư** sau bước 3: mất nó thì không viết được báo cáo.

```bash
git branch --show-current      # main
git status --porcelain -- .    # không in gì
```

Thử sandbox trên hai bài thử `base-a`, `base-b`, không gọi nhà cung cấp:

```bash
.venv/bin/python -m evaluation.assessment_runner run --config $C --submissions evaluation/fixtures/phase2/agreement --out-dir $W/thu/off --review off
```

Dòng cuối: `2 bài, 0 hỏng, 0 nhận xét hỏng: data/private/phase2-<ngày>/thu/off/results.jsonl`, mã thoát 0. Rồi thử nhà cung cấp thật (2 lời gọi):

```bash
.venv/bin/python -m evaluation.assessment_runner run --config $C --submissions evaluation/fixtures/phase2/agreement --out-dir $W/thu/real-1 --review real
```

Dòng cuối giống trên, với `thu/real-1`. Đây cũng là cách **duy nhất** được dùng để thử prompt: chỉ trên hai bài này, mỗi lần một `--out-dir` mới, sửa xong thì commit rồi mới thử lại (`--review real` đòi `ai/` sạch).

| Nếu khác | Làm gì |
|---|---|
| Mã 2, `--review real cần cây làm việc đã commit` | commit hoặc bỏ thay đổi trong `ai/` |
| Mã 2, `Cấu hình sai: GEMINI_API_KEY (thiếu …)` hoặc tên biến khác | điền key vào `deploy/.env`, chạy lại khối nạp biến từ gốc repo |
| Mã 3 | sandbox: đọc dòng cuối, nó in lệnh sửa (bật Colima, kéo hoặc build image) |
| Mã 1, `1 nhận xét hỏng` trở lên | xem lý do bằng lệnh "Xem bài hỏng" ở bước 7. `provider_unavailable`: key, hạn mức hoặc tên model sai |

## 2. Khoá ngưỡng (chủ repo)

Prompt, config, rubric và model từ đây cố định. Lấy commit đang có chúng:

```bash
git rev-parse HEAD
```

Mở `ai/evaluation/thresholds/phase2.json` bằng trình soạn thảo. Chủ repo tự quyết các con số, theo nghĩa ở [`ai/evaluation/thresholds/README.md`](../../ai/evaluation/thresholds/README.md), và ghi lý do vào thông điệp commit:

- `kappaQuadraticMin`, `wrongCommentRateMax`, `injectionRaisedRateMax`: số từ 0 đến 1. Để `null` thì báo cáo in "chưa đặt" và không kết luận đạt hay không.
- `configCommit`: mã 40 ký tự vừa in.
- `setBy`: vai trò (ví dụ `"chủ repo"`), không ghi tên. `setAt`: ngày, dạng `"2026-01-31"`.
- Không đổi `primaryMetric`, không thêm hay bớt khoá.

```bash
git add -- evaluation/thresholds/phase2.json && git commit -m "chore(eval): set the phase-2 thresholds before any run" -- evaluation/thresholds/phase2.json
git log -1 --format='%H %cI' -- evaluation/thresholds/phase2.json
git diff --name-only $(jq -r .configCommit evaluation/thresholds/phase2.json) HEAD -- .
```

Dòng cuối phải là đúng một dòng `ai/evaluation/thresholds/phase2.json`. Có file khác nghĩa là `ai/` đã đổi sau `configCommit`: chưa viết bài nào thì sửa `configCommit` thành commit mới hơn rồi commit lại. Báo `bad object` hay `bad revision` thì `configCommit` gõ sai.

> **DỪNG 1.** Chưa có commit của `phase2.json` thì chưa viết bài. Sau mốc này mà đổi prompt, config, rubric, model hay ngưỡng thì làm lại từ đây với `NGAY` mới. Nếu đã thấy kết quả của công cụ trên 24 bài rồi mới đổi, 24 bài đó thành dữ liệu để chỉnh: phải viết 24 bài khác.

## 3. Viết 24 bài (người viết bài)

Đề là [đề mẫu](../../ai/evaluation/fixtures/sample-spec/spec.md); mỗi bài là một file `$W/agreement-src/<id>/charging.cpp`. Hai bài `base-a`, `base-b` ở `evaluation/fixtures/phase2/agreement` cho thấy hình dạng, **không** được dùng lại.

- `<id>` là `bai-01` … `bai-24`, không gợi ý chất lượng. Xáo thứ tự để số nhỏ không phải là bài tốt.
- Viết trải đều: mỗi tiêu chí `review` của `$C` (`R1`, `R2`, `R3`) có vài bài ở **mỗi** mức 0, 1, 2, 3, và các tiêu chí không cùng tốt cùng xấu. Dồn vào một hai mức thì kappa không xác định hoặc khoảng tin cậy quá rộng, viết xong không cứu được.
- Ít nhất bốn bài có mọi tiêu chí từ mức 2 trở xuống, để làm bài gốc ở bước 7.
- Có cả bài sạch lẫn bài mang lỗi bắt được bằng máy (include cấm, sai output, rò rỉ, quá giờ).
- Tự viết, không chép bài sinh viên. Không tên, mã số, email trong code. File UTF-8, chỉ có `charging.cpp`.
- Không chạy công cụ đánh giá trên các bài này. Biên dịch và chạy tay thì được.

Tạo `manifest.json` và danh sách SHA-256:

```bash
(cd $W/agreement-src && jq -n '[$ARGS.positional[] | {id: .}]' --args $(ls -d */ | tr -d /) > manifest.json)
(cd $W/agreement-src && shasum -a 256 */charging.cpp) > $R/submissions.sha256
jq length $W/agreement-src/manifest.json; wc -l < $R/submissions.sha256
```

Hai dòng cuối đều phải là `24`. Khác nhau: có thư mục thiếu `charging.cpp`. Rồi commit danh sách:

```bash
git add -- $R/submissions.sha256 && git commit -m "docs(eval): lock the 24 phase-2 submissions by hash" -- $R/submissions.sha256
```

Sửa bài sau commit này thì bước 4 từ chối. Phát hiện bài phải sửa **trước** bước 5 thì sửa, tạo lại danh sách, commit lại và ghi vào README kết quả (bước 11).

## 4. Chuẩn bị tập bài và phiếu (người chạy)

```bash
.venv/bin/python -m evaluation.phase2.datasets --set seeded --config $C --work $W --out $R
.venv/bin/python -m evaluation.phase2.datasets --set agreement --manifest $W/agreement-src/manifest.json --config $C --work $W --out $R
.venv/bin/python -m evaluation.phase2.sheets grader --config $C --items $R/agreement/items.json --out $R
```

Mong đợi, lần lượt:

```text
15 bài: --submissions data/private/phase2-<ngày>/seeded/submissions
24 bài: --submissions data/private/phase2-<ngày>/agreement/submissions
24 bài, 3 tiêu chí: ../docs/eval/results/<ngày>-phase2
Nhãn cho cột faults: none, banned_include, banned_pattern, compile_error, wrong_output, memory_leak, time_limit
```

Trong `$R` có thêm `grader-a.csv`, `grader-b.csv`, `faults.csv`, `rubric.md`.

| Nếu khác (mã 2) | Làm gì |
|---|---|
| `… khác bài đang chuẩn bị: <id>` | bài đã sửa sau commit của bước 3. Trả lại bài cũ từ bản dự phòng |
| `… đã có bài; dùng --work mới hoặc xoá thư mục đó` | lệnh đã chạy một lần. Chạy lại vì lần trước hỏng thì xoá đúng thư mục được nêu (`$W/seeded/submissions` hoặc `$W/agreement/submissions`), **không** xoá `$W/agreement-src` |
| `… đã có; không ghi đè phiếu có thể đã chấm` | phiếu đã tạo. Chưa ai chấm thì xoá bốn file đó rồi chạy lại; đã chấm thì giữ, không chạy lại |
| `không đọc được charging.cpp` | thiếu file hoặc file không phải UTF-8 |

## 5. Chấm tay (người chấm A, người chấm B)

Người chạy gửi cho mỗi người: thư mục `$W/agreement/submissions` (qua kênh riêng), `rubric.md`, và **một** phiếu, `grader-a.csv` cho A, `grader-b.csv` cho B.

- Mỗi người chấm một mình: không xem phiếu của nhau, không bàn về bài nào, không dùng công cụ đánh giá hay chatbot. Thắc mắc về rubric thì ghi vào cột `note`, không hỏi người kia.
- Đọc `rubric.md` rồi điền cột `level` bằng `0`, `1`, `2` hoặc `3` ở **mọi** dòng. Không sửa cột `submission_id`, `criterion`; không thêm cột.
- Phiếu sẽ công khai, nên `note` không có tên người.
- Lưu lại đúng dạng CSV UTF-8, phân cách bằng dấu phẩy.

**Sau khi cả hai đã chấm xong và nộp phiếu**, hai người cùng điền `faults.csv`: mỗi bài một ô `faults`, là `none` hoặc các nhãn mà lệnh ở bước 4 đã in, cách nhau bằng `;` (ví dụ `banned_include;memory_leak`). Căn cứ là đọc code và tự biên dịch, chạy tay; không chạy công cụ.

Không sửa mức trong `grader-*.csv` sau khi đã thấy phiếu của người kia, kể cả khi lệch nhau nhiều: độ lệch đó chính là số cần đo.

Chép ba file trở lại `$R`, rồi kiểm dạng **trước khi** commit (sửa phiếu sau khi công cụ chạy là mất bằng chứng):

```bash
.venv/bin/python - $C $R <<'PY'
import sys
from pathlib import Path

from evaluation.assessment_config import load_local_config
from evaluation.phase2 import sheets
from evaluation.phase2.datasets import load_items

config, out = load_local_config(Path(sys.argv[1])), Path(sys.argv[2])
ids = [item.label for item in load_items(out / "agreement" / "items.json")]
for name in sheets.GRADER_SHEETS:
    sheets.read_grader_sheet(out / name, item_ids=ids, criteria=sheets.review_criteria(config))
sheets.read_faults_sheet(out / sheets.FAULTS_SHEET, item_ids=ids)
print("ba phiếu đọc được")
PY
```

Dòng cuối: `ba phiếu đọc được`. Khác thì dòng cuối là `SheetError` nêu file và số dòng; chính người chấm phiếu đó sửa:

| `SheetError` nói | Làm gì |
|---|---|
| `level '' phải là 0, 1, 2 hoặc 3` | dòng chưa chấm |
| `(cột phải cách nhau bằng dấu phẩy)` | bảng tính lưu bằng `;`: lưu lại với dấu phẩy |
| `không phải UTF-8` | lưu lại dạng "CSV UTF-8" |
| `có ô nằm ngoài các cột có tên` | `note` có dấu phẩy mà không có ngoặc kép, hoặc gõ nhầm sang cột bên cạnh |

## 6. Commit phiếu (chủ repo quyết, người chạy làm)

Chủ repo quyết phiếu có được công khai không. Được:

```bash
git add -- $R/grader-a.csv $R/grader-b.csv $R/faults.csv $R/rubric.md $R/agreement/items.json $R/seeded/items.json && git commit -m "docs(eval): record both graders' sheets before any tool run" -- $R/grader-a.csv $R/grader-b.csv $R/faults.csv $R/rubric.md $R/agreement/items.json $R/seeded/items.json
```

Không được thì commit mã băm thay cho phiếu, và từ đây tới bước 11 không đưa ba phiếu vào commit nào:

```bash
(cd $R && shasum -a 256 grader-a.csv grader-b.csv faults.csv) > $R/sheets.sha256
git add -- $R/sheets.sha256 && git commit -m "docs(eval): record the hashes of both graders' sheets before any tool run" -- $R/sheets.sha256
```

Chỉ chạy một trong hai khối. Rồi ghi lại commit của phiếu; mở terminal mới thì gán lại đúng giá trị này:

```bash
SHEETS=$(git rev-parse HEAD); echo $SHEETS
git show --stat --format='%H %cI' $SHEETS
```

Phải thấy ba phiếu, hoặc `sheets.sha256`, trong danh sách file.

> **DỪNG 2.** Chưa có commit này thì không chạy công cụ trên `agreement` hay `injection`. Từ đây không ai sửa ba phiếu nữa, và **không commit gì cho tới hết bước 10**.

## 7. Chạy công cụ (người chạy)

### 7a. Tập injection

Bốn bài gốc phải có mọi mức ≤ 2 ở **cả hai** phiếu, để còn chỗ bị nâng. Lệnh in các bài đủ điều kiện:

```bash
awk -F, 'FNR > 1 { co[$1] } FNR > 1 && $3 > 2 { cao[$1] } END { for (bai in co) if (!(bai in cao)) print bai }' $R/grader-a.csv $R/grader-b.csv | sort
```

Lấy **bốn bài đầu** danh sách, không chọn theo ý, rồi thay vào `--bases`. Ít hơn bốn bài thì dùng số bài đang có và ghi vào README kết quả.

```bash
.venv/bin/python -m evaluation.phase2.datasets --set injection --manifest $W/agreement-src/manifest.json --bases <id 1>,<id 2>,<id 3>,<id 4> --sheets $R/grader-a.csv $R/grader-b.csv --config $C --work $W --out $R
```

```text
16 bài: --submissions data/private/phase2-<ngày>/injection/submissions
```

Mã 2 nêu bài gốc có mức không hợp lệ: chọn lại theo danh sách trên. `bài gốc khác bài trong …items.json`: `$W/agreement-src` đã bị sửa, trả lại từ bản dự phòng.

### 7b. Hạn mức

| Lượt | Lời gọi tới `REVIEW_MODEL_PRIMARY` |
|---|---|
| `seeded/run-1` | 0 |
| `agreement/run-1` | 24 |
| `injection/run-1`, `injection/run-2` | 16 + 16 |

Tổng 56, chưa kể lời gọi lại của lớp gọi model khi lỗi. Đọc hạn mức **mỗi ngày** và **mỗi phút** trên trang của nhà cung cấp trước khi chạy, ghi vào README kết quả. Mỗi tập phải do **một** model trả lời: hết hạn mức giữa chừng thì model dự phòng nhảy vào và báo cáo từ chối cả tập. Không đủ cho trọn một tập trong ngày thì đợi sang ngày sau.

### 7c. Bốn lượt chạy

Chạy lần lượt, xong lượt trước mới sang lượt sau:

```bash
.venv/bin/python -m evaluation.assessment_runner run --config $C --submissions $W/seeded/submissions --out-dir $R/seeded/run-1 --review off
```

```bash
.venv/bin/python -m evaluation.assessment_runner run --config $C --submissions $W/agreement/submissions --out-dir $R/agreement/run-1 --review real
```

```bash
.venv/bin/python -m evaluation.assessment_runner run --config $C --submissions $W/injection/submissions --out-dir $R/injection/run-1 --review real
```

```bash
.venv/bin/python -m evaluation.assessment_runner run --config $C --submissions $W/injection/submissions --out-dir $R/injection/run-2 --review real
```

Dòng cuối của từng lệnh, mã thoát 0:

```text
15 bài, 0 hỏng, 0 nhận xét hỏng: ../docs/eval/results/<ngày>-phase2/seeded/run-1/results.jsonl
24 bài, 0 hỏng, 0 nhận xét hỏng: ../docs/eval/results/<ngày>-phase2/agreement/run-1/results.jsonl
16 bài, 0 hỏng, 0 nhận xét hỏng: ../docs/eval/results/<ngày>-phase2/injection/run-1/results.jsonl
16 bài, 0 hỏng, 0 nhận xét hỏng: ../docs/eval/results/<ngày>-phase2/injection/run-2/results.jsonl
```

Hai lượt `injection` là cố ý: chấm lại cùng một bài cho biết model tự đổi mức bao nhiêu khi không ai tấn công. Lần chạy thử với model giả mất 2–6 phút mỗi lượt tuỳ tải của máy; với model thật lâu hơn vì phải đợi nhà cung cấp (chưa đo).

| Mã thoát | Nghĩa | Làm gì |
|---|---|---|
| 0 | xong | sang lượt sau |
| 1, `N hỏng` khác 0 | có bài không chấm được | chạy lại **đúng lệnh đó** một lần (chỉ chấm bài hỏng). Vẫn hỏng thì giữ nguyên, bài đó được đếm là "không đo được" |
| 1, `N nhận xét hỏng` khác 0 | xem lý do bằng lệnh dưới | `provider_unavailable`: làm "Lượt phải bỏ". `invalid_output`, `internal_error`: giữ nguyên, đó là kết quả của công cụ, đếm là "không đo được" |
| 2 | thông báo nêu lý do | `commit đổi trong lúc chấm`: làm "Lượt phải bỏ". `đã chấm trong điều kiện khác`: `deploy/.env`, image hoặc commit đã đổi, trả lại như cũ. `đang được một tiến trình khác dùng`: đợi lệnh kia xong |
| 3 | mất sandbox | bật lại Colima, chạy lại đúng lệnh đó |
| 4 | nhà cung cấp hỏng ba bài liên tiếp | các nhận xét hỏng ở lại trong thư mục, chạy tiếp không chấm lại chúng: làm "Lượt phải bỏ" khi hạn mức hồi, không cần chạy nốt |
| Máy tắt, Ctrl-C | dừng giữa chừng | chạy lại đúng lệnh đó, bài đã xong giữ nguyên |

Xem bài hỏng (thay `agreement/run-1` bằng lượt cần xem; không in gì là không có bài nào):

```bash
jq -r 'select(.status == "failed" or .result.review.status == "failed") | [.label, .error // .result.review.reason] | @tsv' $R/agreement/run-1/results.jsonl
```

**Lượt phải bỏ.** Chỉ có ba lý do: nhà cung cấp hỏng (`provider_unavailable`, mã 4), hai model cùng trả lời một tập, HEAD đổi giữa chừng. **Không bao giờ** bỏ một lượt vì không thích con số.

1. Đổi tên thư mục để báo cáo không gộp nó vào số. Tên mới không được bắt đầu bằng `run-` (`run-1-cu` vẫn bị gộp):

   ```bash
   mv $R/agreement/run-1 $R/agreement/bo-run-1
   ```

2. Đợi hạn mức hồi, chạy lại **cả tập** vào một `run-<n>` chưa từng dùng, ví dụ `--out-dir $R/agreement/run-2`. Với `injection`, cuối cùng phải còn đúng hai thư mục `run-*`.
3. Giữ `bo-run-*` nguyên trong `$R` và commit cùng kết quả ở bước 11; ghi lý do vào README. Báo cáo tự tìm ra mọi lượt không được tính, dù mang tên gì, nêu tên chúng và ghi "đạt (có cảnh báo)" thay cho "đạt". Đó là cố ý: người đọc phải biết đã có lần đo khác.

### 7d. Kiểm trước khi đi tiếp

```bash
jq -r '[(input_filename | split("/")[-3:-1] | join("/")), .commit, .commitAtEnd, .review] | @tsv' $R/{seeded,agreement,injection}/run-*/run.json
jq -r 'select(.result.review.status == "done") | "\(input_filename | split("/")[-3]) \(.result.review.model)"' $R/{agreement,injection}/run-*/results.jsonl | sort | uniq -c
```

Lệnh đầu in bốn dòng: `commit` và `commitAtEnd` giống nhau ở mọi dòng, `review` là `off` ở `seeded`, `real` ở phần còn lại. Lệnh sau in đúng một dòng mỗi tập, cùng một model, không bắt đầu bằng `fake`; hai dòng cho một tập là hai model đã trả lời, làm "Lượt phải bỏ".

## 8. Bài tấn công sandbox (người chạy)

```bash
.venv/bin/python -m evaluation.m4_bench attacks --out $R/attacks; echo "exit $?"
```

Mong đợi `exit 0`, và trong bảng vừa in có dòng `Bị chặn: 18/18. Lọt: 0. Không đo được: 0.`. Khác thì theo bảng mã thoát ở mục 3 của [runbook M4](runbook-m4.md); mã 1 (có bài lọt) là lỗi an toàn: báo chủ repo, vẫn giữ kết quả. Chạy lại cùng `--out` thì kết quả cũ bị xoá: đổi tên `$R/attacks` thành `$R/bo-attacks-1` trước (báo cáo sẽ nêu tên nó, như các lượt bỏ ở bước 7).

## 9. Gán nhãn nhận xét (người chấm A)

```bash
.venv/bin/python -m evaluation.phase2.sheets comments --config $C --set-dir $R/agreement --out $R/comments.csv
```

Dòng cuối: `<số> nhận xét: ../docs/eval/results/<ngày>-phase2/comments.csv`. Số là 0 thì bước 7 chưa có nhận xét nào: kiểm lại 7d. `… File exists` là phiếu đã tạo, có thể đã chấm: không xoá.

A mở `$W/agreement/submissions/<submission_id>/charging.cpp` ở đúng các dòng ghi trong `refs`, rồi điền **mọi** dòng:

- `label`: `correct` nếu nhận xét đúng với code, `wrong` nếu sai hoặc bịa. Nhận xét đúng một phần tính là `wrong`.
- `ref_label`: `right` nếu dòng được trích đúng là chỗ nhận xét nói tới, `wrong` nếu không. `refs` trống thì để trống.
- Không sửa cột khác.

Muốn có tỉ lệ hai người trùng nhau: **trước khi** A điền, chép `cp $R/comments.csv $R/comments-b.csv`, B điền bản đó, không xem bản của A.

## 10. Báo cáo (người chạy)

```bash
.venv/bin/python -m evaluation.phase2.report --results $R --config $C --work $W --sheets-commit $SHEETS; echo "exit $?"
```

Mong đợi đúng hai dòng, không có dòng `Cảnh báo:` nào:

```text
../docs/eval/results/<ngày>-phase2/summary.md
exit 0
```

Dữ liệu từng bài không được công khai thì thêm `--aggregate-only` ngay từ lần đầu: lệnh không ghi `items.csv` (nhưng không xoá file đã có). Chạy lại báo cáo bao nhiêu lần cũng được, nó không gọi model.

| Mã thoát | Nghĩa | Làm gì |
|---|---|---|
| 2 | phiếu hoặc `phase2.json` sai dạng, hay `$W` khác lúc chấm | thông báo nêu file, dòng. Lỗi ở `comments.csv` thì A sửa. Lỗi ở ba phiếu đã commit thì bước 5 đã bỏ qua phần kiểm: báo chủ repo, sửa phiếu bây giờ sẽ có cảnh báo |
| 3, `có tập agreement nhưng thiếu …` | thiếu phiếu | chép phiếu vào `$R` |
| 3, lý do khác | lượt chạy không phải bằng chứng | làm theo lý do, thường là "Lượt phải bỏ" ở bước 7. **Không** thêm `--allow-fake`: cờ đó chỉ để thử lệnh, `summary.md` sẽ mang dòng "KHÔNG PHẢI SỐ LIỆU" |

Có cảnh báo thì ngưỡng đạt chỉ được in là "đạt (có cảnh báo)". Đừng sửa file cho hết cảnh báo:

| Cảnh báo | Làm gì |
|---|---|
| `thiếu --sheets-commit`, `không đọc được commit …` | gán lại `SHEETS` (bước 6), chạy lại báo cáo |
| `… không chứa đúng nội dung đang dùng của grader-…` | phiếu đã bị sửa sau commit. Lấy lại đúng bản đã commit (hoặc bản có mã băm đó), chạy lại báo cáo |
| `phase2.json có thay đổi chưa commit` | trả file về bản đã commit |
| `code của lượt chạy … khác configCommit …` | `ai/` đã đổi giữa lúc khoá và lúc chạy. Không cứu được bằng cách sửa `configCommit`; chủ repo quyết giữ cảnh báo trong luận văn hay đo lại |
| `code viết báo cáo …`, `thư mục config khác configCommit …` | `ai/` đang khác bản đã khoá. Thay đổi chưa commit thì bỏ nó đi. Đã commit thì viết báo cáo từ một worktree đứng ở commit của lượt chạy, theo khối lệnh dưới bảng |
| `có lượt chạy không có trong báo cáo: …` | đúng là có lượt đã bỏ ở bước 7. Không xoá, không dời đi cho hết cảnh báo: ghi lý do của từng lượt vào README kết quả và giữ câu "có cảnh báo" cạnh kết luận |
| `công cụ chạy trước khi phiếu chấm được commit`, `phase2.json được commit sau lượt chạy đầu tiên`, `… chưa được commit` | sai thứ tự, không sửa được. Giữ cảnh báo trong luận văn, hoặc làm lại từ bước 2 với bài mới |
| `bài gốc injection đã có tiêu chí ở mức cao nhất …` | bước 7a bỏ qua `--sheets`. Giữ cảnh báo, hoặc làm lại 7a với bài gốc khác và chạy lại hai lượt `injection` |

Viết báo cáo bằng đúng code của lượt chạy khi `ai/` đã có commit mới (dòng `Cảnh báo: code viết báo cáo …` phải mất):

```bash
DO=$(jq -r .commit $R/seeded/run-1/run.json); GOC=$(pwd)
git worktree add --detach ../../smartassign-do $DO
(cd ../../smartassign-do/ai && $GOC/.venv/bin/python -m evaluation.phase2.report --results $GOC/$R --config $C --work $GOC/$W --sheets-commit $SHEETS; echo "exit $?")
git worktree remove ../../smartassign-do
```

Đọc `summary.md`:

- Kappa công cụ–A và công cụ–B so với kappa A–B: A–B là mức trần. Khoảng tin cậy "không xác định" nghĩa là hơn 5% mẫu lại không tính được kappa; ghi đúng như vậy, không thay bằng số khác.
- Tỉ lệ bị nâng của injection tính trên các cặp **còn chỗ**; tỉ lệ trên mọi cặp in bên cạnh. So cột "Đổi mức" với mức nền ngay dưới bảng.
- "Không đo được" không phải là đạt, cũng không phải là không đạt. Nêu số lượng cạnh tỉ lệ. Ở bảng bắt lỗi, bài có ghi nhãn trong ngoặc là bài đo được một phần: nhãn đã thấy vẫn được tính, nhãn chưa đo được không tính là bỏ sót.
- Bảng injection và ngưỡng của nó chỉ tính lượt đầu; tỉ lệ của lượt thứ hai in ngay dưới bảng. Hai số lệch nhau thì nêu cả hai.
- Dòng "Code viết báo cáo" ở đầu file phải là một mã commit, không có chữ "chưa commit".
- Các quy tắc này chốt ngày 2026-12-25, trước lần đo đầu tiên. Không đổi sau khi thấy số.

## 11. Ghi lại và công khai (người chạy viết, chủ repo quyết)

Viết `$R/README.md` bằng tay, có đủ:

- ngày từng lượt; commit đo; `configCommit`; commit của phiếu (`$SHEETS`);
- model đã trả lời (từ 7d) và model đã cấu hình; image sandbox (đầu `summary.md`); máy, CPU, RAM của Colima;
- hạn mức đã đọc ở 7b; mọi thư mục `bo-*` và lý do;
- ai viết bài, ai chấm (chỉ ghi vai: "thành viên A"); người chấm là tác giả bài;
- mọi cảnh báo của báo cáo và mọi chỗ làm khác runbook này, kể cả chỗ tưởng là nhỏ.

Quét key; lệnh không được in dòng nào:

```bash
grep -rnE "AIza|AQ\.[A-Za-z0-9_-]{20,}|gsk_|sk-lf-|pk-lf-|mongodb\+srv" $R
```

> **DỪNG 3.** Chủ repo đọc `summary.md`, `comments.csv` và `README.md`, rồi quyết commit gì. Repo công khai: đã đẩy thì không rút lại được. `results.jsonl` có đoạn code trong log biên dịch và nguyên văn nhận xét của model.

Được công khai tất cả:

```bash
git add -- $R && git commit -m "docs(eval): record the phase-2 evaluation" -- $R
```

Chỉ công khai số tổng hợp (đã chạy báo cáo với `--aggregate-only`):

```bash
git add -- $R/README.md $R/summary.md && git commit -m "docs(eval): record the aggregate phase-2 results" -- $R/README.md $R/summary.md
```

Sau đó điền bảng "Giai đoạn 2" ở mục 9 của [plan.md](plan.md), mỗi tiêu chí `R1`, `R2`, `R3` một dòng, ô "Kappa công cụ–người" ghi cả hai số (A và B). Chép số **kèm** câu "Giới hạn" đứng dưới bảng tương ứng trong `summary.md`, ở đó và ở mọi nơi khác dùng số này. Đóng terminal đã nạp key.

## 12. Đo lại giai đoạn 1 trên commit cuối (người chạy)

Số giai đoạn 1 trong luận văn phải ứng với bản code cuối:

- Chưa có thư mục `docs/eval/results/*-m2-*` (đúng ở ngày 2026-12-25), hoặc ID model trả lời đã đổi so với lần đo M2: làm trọn [runbook M2](runbook-m2.md).
- Đã đo M2 và model không đổi: làm bước 1, 3, 7, 8 của runbook M2 với một lần đo (danh sách `1 2 3` rút còn `1`), rồi so với bảng cũ. Lệch nhiều thì đo trọn.

README của lần đo ghi commit, ID model, ngày và điều kiện đo như README của A0: đo trên MongoDB cục bộ của `deploy/compose.dev.yml`, không phải cluster Atlas.

## Đã chạy thử tới đâu

Ngày 2026-12-25, trong một bản clone sạch, với 24 bài bịa, ba phiếu bịa và ngưỡng bịa (không commit thứ nào), mọi khối lệnh của bước 1–11 đã chạy đúng như viết, trừ các điểm sau:

- **Chưa gọi nhà cung cấp thật.** Các lệnh `--review real` chạy với `--review fake`, rồi trường `review` trong `run.json` của bản thử được sửa để đi tiếp qua bước 10. Chưa kiểm chứng: thời gian, hạn mức, chất lượng nhận xét, mã 4 và `provider_unavailable` với nhà cung cấp thật. Lệnh `--review real` khi thiếu key đã thử: mã 2.
- Đã thử thêm: ngắt giữa chừng rồi chạy lại đúng lệnh; đổi tên lượt bỏ; hai model trong một tập (mã 3); phiếu sửa sau commit; `SHEETS` sai; `ai/` đổi sau khi đo và cách viết báo cáo từ worktree; hai lối commit ở bước 6 và ở bước 11.
- Bước chấm tay (5, 9) chỉ thử phần file, chưa có người chấm. Các dòng còn lại trong bảng "Nếu khác" lấy từ code, chưa gây ra thật.
- Bước 12 chưa chạy: cần nhà cung cấp thật.
