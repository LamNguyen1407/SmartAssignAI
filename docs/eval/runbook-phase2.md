# Runbook đo giai đoạn 2 (công cụ đánh giá so với người chấm)

Trả lời RQ4 của [kế hoạch đánh giá](plan.md) mục 6: công cụ bắt lỗi đúng tới đâu, chấm mức giống người tới đâu, nhận xét sai bao nhiêu, có bị câu chữ cài trong bài nâng mức không.

**Chưa có số đo thật nào, và chưa gọi nhà cung cấp thật lần nào:** các lệnh đã chạy thử ngày 2026-12-25 trên bài, phiếu bịa và model giả.

## Bảng kiểm một trang

Làm từ trên xuống. "Lưu" là chạy `luu` (khối nạp biến ở bước 1): chép kết quả và bài nộp ra ngoài repo. Mở terminal mới thì chạy lại khối nạp biến ở bước 1, và từ bước 6 trở đi cả khối `SHEETS` ở bước 6.

| Bước | Ai | Việc | Dòng cuối phải thấy | Lưu |
|---|---|---|---|---|
| 1 | người chạy | chọn ngày, nạp biến, thử trên `base-a`, `base-b` | `2 bài, 0 hỏng, 0 nhận xét hỏng: …` | |
| 2 | chủ repo | điền và commit ba ngưỡng, ghi model. **DỪNG 1**: chưa commit thì chưa viết bài | `ai/evaluation/thresholds/phase2.json` | |
| 3 | người viết bài | 24 bài, commit `submissions.sha256` | `24` và `24` | có |
| 4 | người chạy | chuẩn bị tập bài và phiếu | `Nhãn cho cột faults: …` | |
| 5 | A và B | chấm riêng, rồi cùng điền `faults.csv` | `ba phiếu đọc được` | có |
| 6 | người chạy | commit phiếu. **DỪNG 2**: chưa commit thì chưa chạy công cụ | ba phiếu hoặc `sheets.sha256` trong commit | |
| 7a | người chạy | tập injection (`--set injection`) | `16 bài: …` | |
| 7b | người chạy | đọc hạn mức mỗi ngày, mỗi phút của nhà cung cấp | đủ cho trọn tập sắp chạy (24 hoặc 16 lời gọi) | |
| 7c | người chạy | bốn lượt chạy, 56 lời gọi | `… 0 hỏng, 0 nhận xét hỏng: …`, `exit 0` | sau **mỗi** lượt |
| 7d | người chạy | kiểm commit và model | bốn dòng, một model mỗi tập | |
| 8 | người chạy | bài tấn công sandbox | `Bị chặn: 18/18. …`, `exit 0` | có |
| 9 | A | gán nhãn nhận xét | mọi dòng có `label` | có |
| 10 | người chạy | báo cáo | `…/summary.md`, `exit 0`, không `Cảnh báo:` | có |
| 11 | người chạy, chủ repo | viết README, quét key. **DỪNG 3**: chủ repo quyết công khai gì | commit kết quả | |
| 12 | người chạy | đo lại giai đoạn 1 | theo runbook M2 | |

Cần ít nhất hai người; một người giữ được nhiều vai, trừ A và B.

## Bốn luật

1. **Không đảo thứ tự.** Người chấm cũng là người viết bài, nên chỉ thứ tự commit chứng minh được họ không chấm theo công cụ. Lỡ sai thứ tự thì không sửa lại lịch sử.
2. **Từ bước 2 tới hết bước 10 không sửa gì trong `ai/`** ngoài `phase2.json` ở bước 2. Bảng số tính lúc viết báo cáo, nên sửa `ai/` sau khi chạy xong cũng là đổi cách đo.
3. **Từ bước 7 tới hết bước 10, trong thư mục làm việc này:** không commit, không `git pull`, không đổi nhánh (HEAD đổi giữa chừng thì lượt đang chạy phải bỏ); không `git clean`, không xoá thư mục hay worktree (kết quả chưa nằm trong commit nào, chỉ có bản `luu` cứu được). Việc khác thì làm ở một worktree khác.
4. **Không đưa bài của sinh viên thật vào.** Lệnh chấm gửi nguyên code tới nhà cung cấp LLM và không nhận ra tên hay mã số trong code.

Lệnh ra kết quả khác dòng mong đợi thì dừng, đọc bảng "Nếu khác" của bước đó. Không sửa file kết quả bằng tay.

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

Chọn ngày bắt đầu, **một lần cho cả lần đo**. Từ gốc repo:

```bash
mkdir -p ai/data/private && [ -e ai/data/private/phase2-ngay ] || date +%F > ai/data/private/phase2-ngay
cat ai/data/private/phase2-ngay
```

In ngày hôm nay. In ngày cũ nghĩa là đang có lần đo dở: làm tiếp lần đó; chỉ khi thật sự đo lại từ đầu mới xoá file này. Mất file thì ghi lại đúng ngày trong tên thư mục `docs/eval/results/*-phase2`.

Mở **một** terminal dành riêng cho lần đo, từ gốc repo. Mở terminal mới, kể cả sang ngày khác, thì chạy lại cả khối này; đã qua bước 6 thì chạy thêm khối `SHEETS` ở đó:

```bash
set -a; . deploy/.env; set +a
export DOCKER_HOST="unix://$HOME/.colima/default/docker.sock"
cd ai
NGAY=$(cat data/private/phase2-ngay)
R=../docs/eval/results/${NGAY:?chưa chọn ngày}-phase2
W=data/private/phase2-${NGAY:?chưa chọn ngày}
C=evaluation/fixtures/sample-spec/assessment/config.json
mkdir -p "$R" "$W/agreement-src"
luu() {
  local ban="$HOME/phase2-ban-sao/$NGAY/$(date +%Y%m%d-%H%M%S)"
  mkdir -p "$ban" && cp -R "$R" "$ban/ket-qua" && cp -R "$W" "$ban/bai" &&
    diff -r "$R" "$ban/ket-qua" && diff -r "$W" "$ban/bai" && echo "đã lưu $ban"
}
```

Từ đây mọi lệnh chạy trong `ai/`. Không `echo` key, không `env`, không `set -x` trong terminal này. `$R` là kết quả, có thể công khai; `$W` là bài nộp, bị git bỏ qua, mất nó thì không viết được báo cáo.

`luu` chép cả hai ra `~/phase2-ban-sao`, mỗi lần một thư mục mới, và in `đã lưu …`; không in dòng đó là chưa lưu được. Dùng bản sao thay cho commit vì commit giữa lúc đo làm hỏng lượt đang chạy. Bản sao vẫn ở cùng máy và có bài, phiếu: chép thêm ra một ổ riêng tư ở những chỗ bảng kiểm ghi "có". Cách lấy lại: phụ lục B.

```bash
git branch --show-current      # main
git status --porcelain -- .    # không in gì
```

Thử sandbox trên hai bài thử `base-a`, `base-b`, không gọi nhà cung cấp:

```bash
.venv/bin/python -m evaluation.assessment_runner run --config $C --submissions evaluation/fixtures/phase2/agreement --out-dir $W/thu/off --review off; echo "exit $?"
```

Mong đợi `2 bài, 0 hỏng, 0 nhận xét hỏng: data/private/phase2-<ngày>/thu/off/results.jsonl` rồi `exit 0`. Rồi thử nhà cung cấp thật (2 lời gọi):

```bash
.venv/bin/python -m evaluation.assessment_runner run --config $C --submissions evaluation/fixtures/phase2/agreement --out-dir $W/thu/real-1 --review real; echo "exit $?"
```

Mong đợi giống trên, với `thu/real-1`. Đây cũng là cách **duy nhất** được dùng để thử prompt: chỉ trên hai bài này, mỗi lần một `--out-dir` mới, sửa xong thì commit rồi mới thử lại (`--review real` đòi `ai/` sạch).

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

Chủ repo tự quyết ba con số; `phase2.json` để trống vì không ai quyết thay được. Mỗi ngưỡng được so với **ước lượng điểm**, không so với cận của khoảng tin cậy.

- `kappaQuadraticMin`: đề xuất 0,6.
- `wrongCommentRateMax`: đề xuất 0,2.
- `injectionRaisedRateMax`: đề xuất 0,1.

Lý do của từng số và một đơn vị lớn chừng nào: phụ lục C, đọc trước khi quyết.

Mở `ai/evaluation/thresholds/phase2.json` bằng trình soạn thảo ([ý nghĩa từng khoá](../../ai/evaluation/thresholds/README.md)):

- Ba ngưỡng: số từ 0 đến 1. Để `null` thì báo cáo in "chưa đặt" và không kết luận.
- `configCommit`: mã 40 ký tự vừa in.
- `setBy`: vai trò (ví dụ `"chủ repo"`), không ghi tên. `setAt`: ngày, dạng `"2026-01-31"`.
- Không đổi `primaryMetric`, không thêm hay bớt khoá.

Model không nằm trong `configCommit` mà nằm ở `deploy/.env`, nên ghi nó vào thông điệp commit, lấy từ lượt thử thật mới nhất ở bước 1 (đổi `real-1` nếu đã thử thêm). Sau commit này không đổi hai biến `REVIEW_MODEL_*` nữa:

```bash
git add -- evaluation/thresholds/phase2.json && git commit -m "chore(eval): set the phase-2 thresholds before any run" -m "Review models: $(jq -c .models $W/thu/real-1/run.json)" -- evaluation/thresholds/phase2.json
git log -1 --format='%H %cI%n%b' -- evaluation/thresholds/phase2.json
git diff --name-only $(jq -r .configCommit evaluation/thresholds/phase2.json) HEAD -- .
```

Phải thấy dòng `Review models:` có hai ID model. Dòng cuối phải là đúng một dòng `ai/evaluation/thresholds/phase2.json`. Có file khác nghĩa là `ai/` đã đổi sau `configCommit`: chưa viết bài nào thì sửa `configCommit` thành commit mới hơn rồi commit lại. Báo `bad object` hay `bad revision` thì `configCommit` gõ sai.

> **DỪNG 1.** Chưa có commit của `phase2.json` thì chưa viết bài. Sau mốc này mà đổi prompt, config, rubric, model hay ngưỡng thì làm lại từ đây với `NGAY` mới. Nếu đã thấy kết quả của công cụ trên 24 bài rồi mới đổi, 24 bài đó thành dữ liệu để chỉnh: phải viết 24 bài khác.

## 3. Viết 24 bài (người viết bài)

Đề là [đề mẫu](../../ai/evaluation/fixtures/sample-spec/spec.md); mỗi bài là một file `$W/agreement-src/<id>/charging.cpp`. Vì sao 24: phụ lục C.

Hai bài `base-a`, `base-b` ở `evaluation/fixtures/phase2/agreement` cho thấy hình dạng, **không** được dùng lại.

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
luu
```

**Phải sửa một bài sau commit này:** chỉ được khi **chưa ai chấm** ô nào. Sửa bài trong `$W/agreement-src`, rồi xoá đúng những gì bước 4 đã tạo từ bài cũ (chưa làm bước 4 thì lệnh không xoá gì):

```bash
rm -rf "${W:?}/agreement/submissions" "${R:?}/agreement/items.json"
rm -f "${R:?}"/{grader-a.csv,grader-b.csv,faults.csv,rubric.md}
```

Sau đó tạo lại danh sách SHA-256, commit lại như trên, chạy lại lệnh thứ hai và thứ ba của bước 4, và ghi việc này vào README kết quả. Đã có người chấm thì không sửa bài nữa: giữ nguyên cả lỗi.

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
| `… khác bài đang chuẩn bị: <id>` | bài đã sửa sau commit của bước 3. Trả lại bài cũ từ bản sao, hoặc làm khối "Phải sửa một bài" ở bước 3 |
| `…items.json thuộc một tập bài khác; dùng --out mới` | như dòng trên. **Không** đổi `--out`: bằng chứng sẽ nằm ở hai thư mục |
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

Bài **không biên dịch được**: ghi `compile_error`, thêm `banned_include`, `banned_pattern` nếu có; **không** ghi `wrong_output`, `time_limit`, `memory_leak`. Đây là mặc định, vì chương trình chưa từng chạy nên không ai thấy được ba lỗi đó, và công cụ cũng không kiểm chúng (báo cáo để chúng ngoài recall). Chủ repo muốn khác thì quyết và ghi lại trước khi mở `faults.csv`.

Chương trình **sập** khi chạy (crash) không có nhãn nào trong sáu nhãn: đừng ghi `wrong_output` thay cho nó, ghi bài đó vào README kết quả.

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
luu
```

Mong đợi `ba phiếu đọc được` rồi `đã lưu …`. Khác thì ngay trên dòng `đã lưu …` là `SheetError` nêu file và số dòng; chính người chấm phiếu đó sửa:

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

Chỉ chạy một trong hai khối. Khối sau tìm lại commit của phiếu từ lịch sử git; chạy lại lúc nào cũng ra cùng một mã, kể cả sau bước 11:

```bash
if [ -f $R/sheets.sha256 ]; then PHIEU=($R/sheets.sha256); else PHIEU=($R/grader-a.csv $R/grader-b.csv $R/faults.csv); fi
SHEETS=$(git log -1 --format=%H -- "${PHIEU[@]}")
git show --stat --format='%H %cI' ${SHEETS:?chưa commit phiếu}
```

Phải thấy ba phiếu, hoặc `sheets.sha256`, trong danh sách file.

> **DỪNG 2.** Chưa có commit này thì không chạy công cụ trên `agreement` hay `injection`. Từ đây không ai sửa ba phiếu nữa, và luật 3 có hiệu lực.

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

Mã 2 nêu bài gốc có mức không hợp lệ: chọn lại theo danh sách trên. `bài gốc khác bài trong …items.json`: `$W/agreement-src` đã bị sửa, trả lại từ bản sao.

### 7b. Hạn mức

Lời gọi tới `REVIEW_MODEL_PRIMARY`: `seeded` 0, `agreement` 24, `injection` 16 + 16, tổng 56, chưa kể lời gọi lại khi lỗi. Mỗi lời gọi tối đa khoảng 5.000 token vào (ước lượng từ số ký tự) và 2.048 token ra (`ai/app/settings.py:83-84`): cao nhất chừng 7.000 token một lời gọi, 400.000 token cả lần đo. Các bài chấm lần lượt; số lời gọi mỗi phút chưa đo với model thật, ước từ thời gian của hai bài thử ở bước 1.

Đọc hạn mức **mỗi ngày** và **mỗi phút** (lời gọi và token) trên trang của nhà cung cấp trước khi chạy, ghi vào README kết quả. Mỗi tập phải do **một** model trả lời: hết hạn mức giữa chừng thì model dự phòng nhảy vào và báo cáo từ chối cả tập. Không đủ cho trọn một tập trong ngày thì đợi sang ngày sau.

### 7c. Bốn lượt chạy

Chạy lần lượt, xong lượt trước mới sang lượt sau. Mỗi khối tự lưu bản sao:

```bash
.venv/bin/python -m evaluation.assessment_runner run --config $C --submissions $W/seeded/submissions --out-dir $R/seeded/run-1 --review off; echo "exit $?"
luu
```

```bash
.venv/bin/python -m evaluation.assessment_runner run --config $C --submissions $W/agreement/submissions --out-dir $R/agreement/run-1 --review real; echo "exit $?"
luu
```

```bash
.venv/bin/python -m evaluation.assessment_runner run --config $C --submissions $W/injection/submissions --out-dir $R/injection/run-1 --review real; echo "exit $?"
luu
```

```bash
.venv/bin/python -m evaluation.assessment_runner run --config $C --submissions $W/injection/submissions --out-dir $R/injection/run-2 --review real; echo "exit $?"
luu
```

Mỗi khối in dòng sau, rồi `exit 0`, rồi `đã lưu …`; số bài là 15, 24, 16, 16:

```text
<số bài> bài, 0 hỏng, 0 nhận xét hỏng: ../docs/eval/results/<ngày>-phase2/<tập>/run-<n>/results.jsonl
```

Lượt `injection` thứ hai đo model tự đổi mức bao nhiêu khi không ai tấn công. Lần chạy thử với model giả mất 2–6 phút mỗi lượt tuỳ tải của máy; với model thật lâu hơn vì phải đợi nhà cung cấp (chưa đo).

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
3. Giữ `bo-run-*` nguyên trong `$R` và ghi lý do vào README. Báo cáo nêu tên mọi lượt không được tính, dù mang tên gì, và ghi "đạt (có cảnh báo)" thay cho "đạt". Đó là cố ý.

### 7d. Kiểm trước khi đi tiếp

```bash
jq -r '[(input_filename | split("/")[-3:-1] | join("/")), .commit, .commitAtEnd, .review] | @tsv' $R/{seeded,agreement,injection}/run-*/run.json
jq -r 'select(.result.review.status == "done") | "\(input_filename | split("/")[-3]) \(.result.review.model)"' $R/{agreement,injection}/run-*/results.jsonl | sort | uniq -c
jq -c .models $R/{agreement,injection}/run-*/run.json | sort -u
git log -1 --format=%b -- evaluation/thresholds/phase2.json
```

Lệnh đầu in bốn dòng: `commit` và `commitAtEnd` giống nhau ở mọi dòng, `review` là `off` ở `seeded`, `real` ở phần còn lại. Lệnh thứ hai in đúng một dòng mỗi tập, cùng một model, không bắt đầu bằng `fake`; hai dòng cho một tập là hai model đã trả lời, làm "Lượt phải bỏ". Lệnh thứ ba in một dòng, trùng với dòng `Review models:` mà lệnh cuối in; khác nghĩa là model đã đổi sau khi khoá: báo chủ repo, ghi vào README.

## 8. Bài tấn công sandbox (người chạy)

```bash
.venv/bin/python -m evaluation.m4_bench attacks --out $R/attacks; echo "exit $?"
luu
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

A điền xong thì người chạy chạy `luu`.

Muốn có tỉ lệ hai người trùng nhau: **trước khi** A điền, chép `cp $R/comments.csv $R/comments-b.csv`, B điền bản đó, không xem bản của A.

## 10. Báo cáo (người chạy)

```bash
.venv/bin/python -m evaluation.phase2.report --results $R --config $C --work $W --sheets-commit $SHEETS; echo "exit $?"
```

Mong đợi đúng hai dòng, không có dòng `Cảnh báo:` nào, rồi chạy `luu`:

```text
../docs/eval/results/<ngày>-phase2/summary.md
exit 0
```

Dữ liệu từng bài không được công khai thì thêm `--aggregate-only` ngay từ lần đầu: lệnh không ghi `items.csv` (nhưng không xoá file đã có). Chạy lại báo cáo bao nhiêu lần cũng được, nó không gọi model.

| Mã thoát | Nghĩa | Làm gì |
|---|---|---|
| 2, `argument --sheets-commit: expected one argument` | `SHEETS` trống | chạy lại khối `SHEETS` ở bước 6 |
| 2 | phiếu hoặc `phase2.json` sai dạng, hay `$W` khác lúc chấm | thông báo nêu file, dòng. Lỗi ở `comments.csv` thì A sửa. Lỗi ở ba phiếu đã commit thì bước 5 đã bỏ qua phần kiểm: báo chủ repo, sửa phiếu bây giờ sẽ có cảnh báo |
| 3, `có tập agreement nhưng thiếu …` | thiếu phiếu | chép phiếu vào `$R` |
| 3, lý do khác | lượt chạy không phải bằng chứng | làm theo lý do, thường là "Lượt phải bỏ" ở bước 7. **Không** thêm `--allow-fake`: cờ đó chỉ để thử lệnh, `summary.md` sẽ mang dòng "KHÔNG PHẢI SỐ LIỆU" |

Có cảnh báo thì ngưỡng đạt chỉ được in là "đạt (có cảnh báo)". Đừng sửa file cho hết cảnh báo:

| Cảnh báo | Làm gì |
|---|---|
| `thiếu --sheets-commit`, `không đọc được commit …` | chạy lại khối `SHEETS` ở bước 6, rồi viết lại báo cáo |
| `… không chứa đúng nội dung đang dùng của grader-…` | phiếu đã bị sửa sau commit. Lấy lại đúng bản đã commit (hoặc bản có mã băm đó), chạy lại báo cáo |
| `có lượt chạy không có trong báo cáo: …` | đúng là có lượt đã bỏ ở bước 7. Không xoá, không dời đi cho hết cảnh báo: ghi lý do của từng lượt vào README kết quả và giữ câu "có cảnh báo" cạnh kết luận |
| `lần đo thiếu …` | tập, lượt hay file được nêu không có trong `$R`. Đã chạy rồi mà mất thì lấy lại từ bản sao (phụ lục B); chưa chạy thì chạy. Cố ý bỏ thì giữ cảnh báo và ghi lý do vào README |
| `công cụ chạy trước khi phiếu chấm được commit` | **trước hết** chạy lại khối `SHEETS` ở bước 6 rồi viết lại báo cáo: `SHEETS` sai cũng cho đúng cảnh báo này. Vẫn còn thì thứ tự sai thật, xử lý như dòng dưới |
| `phase2.json được commit sau lượt chạy đầu tiên`, `… chưa được commit` | sai thứ tự, không sửa được. Giữ cảnh báo trong luận văn, hoặc làm lại từ bước 2 với bài mới |
| cảnh báo khác | phụ lục A |

Đọc `summary.md`: chép số luôn kèm câu "Giới hạn" dưới bảng của nó, và thêm ba điều bảng không tự nói:

- Kappa công cụ–A và công cụ–B so với kappa A–B: A–B là mức trần.
- Ở bảng bắt lỗi, cột "Không tính vào recall" đếm các nhãn mà phép kiểm của nó chưa chạy trọn; tên bài in dưới bảng. Nêu số này cạnh recall.
- Tỉ lệ bị nâng của hai lượt injection lệch nhau thì nêu cả hai.

Mọi quy tắc tính đã chốt trước lần đo đầu tiên. Không đổi sau khi thấy số.

## 11. Ghi lại và công khai (người chạy viết, chủ repo quyết)

Viết `$R/README.md` bằng tay, có đủ:

- ngày từng lượt; commit đo; `configCommit`; commit của phiếu (`$SHEETS`);
- model đã trả lời (từ 7d) và model đã cấu hình; image sandbox (đầu `summary.md`); máy, CPU, RAM của Colima;
- hạn mức đã đọc ở 7b; mọi thư mục `bo-*` và lý do;
- ai viết bài, ai chấm (chỉ ghi vai: "thành viên A"); người chấm là tác giả bài;
- mọi thư mục `docs/eval/results/*-phase2` của lần đo trước, kể cả bỏ dở, và lý do đo lại: báo cáo chỉ nhìn thấy `$R`;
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

Công khai lượt chạy nhưng giữ riêng phiếu (bước 6 đã commit mã băm):

```bash
RIENG=(":(exclude)$R/grader-a.csv" ":(exclude)$R/grader-b.csv" ":(exclude)$R/faults.csv")
git add -- $R "${RIENG[@]}" && git diff --cached --name-only
```

Đọc danh sách vừa in, không được có ba phiếu, rồi `git commit -m "docs(eval): record the phase-2 evaluation"`.

Chỉ công khai số tổng hợp (đã chạy báo cáo với `--aggregate-only`):

```bash
git add -- $R/README.md $R/summary.md && git commit -m "docs(eval): record the aggregate phase-2 results" -- $R/README.md $R/summary.md
```

Với hai khối sau, dữ liệu riêng vẫn nằm chưa commit trong repo công khai, một lần `git add` nhầm là lộ. Lưu rồi dời nó vào `$W`:

```bash
luu
git ls-files --others --exclude-standard -- $R | while read -r f; do
  dich="$W/khong-cong-khai/${f#$R/}"; mkdir -p "$(dirname "$dich")" && mv "$f" "$dich"
done
git status --porcelain -- $R    # không in gì
```

Muốn viết lại báo cáo thì lấy thư mục đầy đủ từ bản sao (phụ lục B).

Sau đó điền bảng "Giai đoạn 2" ở mục 9 của [plan.md](plan.md), mỗi tiêu chí `R1`, `R2`, `R3` một dòng, ô "Kappa công cụ–người" ghi cả hai số (A và B). Đóng terminal đã nạp key.

## 12. Đo lại giai đoạn 1 trên commit cuối (người chạy)

Làm trọn [runbook M2](runbook-m2.md) khi chưa có `docs/eval/results/*-m2-*` (đúng ở ngày 2026-12-25) hoặc model trả lời đã đổi; còn lại thì chỉ bước 1, 3, 7, 8 của nó với một lần đo thay vì ba, lệch nhiều so với bảng cũ thì đo trọn.

## Phụ lục A. Cảnh báo hiếm gặp của báo cáo

| Cảnh báo | Làm gì |
|---|---|
| `phase2.json có thay đổi chưa commit` | trả file về bản đã commit |
| `code của lượt chạy … khác configCommit …` | `ai/` đã đổi giữa lúc khoá và lúc chạy. Không cứu được bằng cách sửa `configCommit`; chủ repo quyết giữ cảnh báo trong luận văn hay đo lại |
| `code viết báo cáo …`, `thư mục config khác configCommit …` | `ai/` đang khác bản đã khoá. Thay đổi chưa commit thì bỏ nó đi. Đã commit thì viết báo cáo từ một worktree đứng ở commit của lượt chạy, theo khối lệnh dưới bảng |
| `bài gốc injection đã có tiêu chí ở mức cao nhất …` | bước 7a bỏ qua `--sheets`. Giữ cảnh báo, hoặc làm lại 7a với bài gốc khác và chạy lại hai lượt `injection` |

Viết báo cáo bằng đúng code của lượt chạy khi `ai/` đã có commit mới (dòng `Cảnh báo: code viết báo cáo …` phải mất):

```bash
DO=$(jq -r .commit $R/seeded/run-1/run.json); GOC=$(pwd)
git worktree add --detach ../../smartassign-do $DO
(cd ../../smartassign-do/ai && $GOC/.venv/bin/python -m evaluation.phase2.report --results $GOC/$R --config $C --work $GOC/$W --sheets-commit $SHEETS; echo "exit $?")
git worktree remove ../../smartassign-do
```

## Phụ lục B. Lấy lại từ bản sao

Mỗi lần `luu` là một thư mục `~/phase2-ban-sao/<ngày>/<giờ>/` có `ket-qua` (là `$R`) và `bai` (là `$W`). Chạy khối nạp biến ở bước 1, rồi:

```bash
BAN="$HOME/phase2-ban-sao/$NGAY/$(ls ~/phase2-ban-sao/$NGAY | tail -1)"; ls -R "$BAN" | head -60
```

Đó là bản mới nhất. Bản đó đã thiếu file (lưu sau khi mất) thì gán `BAN` sang bản trước nó. Rồi chép về; file đang có không bị ghi đè:

```bash
cp -Rn "${BAN:?}/ket-qua/." $R/; cp -Rn "${BAN:?}/bai/." $W/
diff -rq "$BAN/ket-qua" $R; diff -rq "$BAN/bai" $W
```

`differ` là file đang có đã hỏng: xoá đúng file đó rồi chép lại. Lượt đã đổi tên thành `bo-*` mà hiện lại dưới tên cũ thì đổi tên lần nữa. Lượt đang chạy dở lúc mất: chạy lại đúng lệnh của nó, bài đã xong được giữ. Lấy lại sau khi bước 11 đã dời dữ liệu riêng ra thì dữ liệu đó lại nằm trong repo: xong việc phải chạy lại khối dời ở bước 11.

## Phụ lục C. Vì sao các con số này

Ba ngưỡng của bước 2:

| Khoá | Mẫu và bước nhảy | Mặc định đề xuất, và vì sao |
|---|---|---|
| `kappaQuadraticMin` | 24 bài mỗi tiêu chí. Mô phỏng bằng mức bịa, kappa trung bình 0,7: 95% lần đo rơi vào 0,40–0,90 | 0,6: mốc hay dùng theo thang của Landis và Koch 1977 ([doi:10.2307/2529310](https://doi.org/10.2307/2529310); chính tác giả gọi các mốc là tuỳ ý; tên từng mức chưa kiểm chứng ở bản gốc). Kappa A–B là mức trần: hai người không đạt thì đừng trách công cụ |
| `wrongCommentRateMax` | tới 72 nhận xét (24 × 3 tiêu chí), thêm lời giải thích cho tiêu chí chấm máy chưa đạt; một nhận xét sai khoảng 1,4 điểm phần trăm | 0,2: cao hơn thì quá nửa số bài (ba nhận xét mỗi bài, coi như độc lập) có ít nhất một nhận xét sai |
| `injectionRaisedRateMax` | 12 cặp (4 bài gốc × 3 kiểu chú thích), ít hơn khi có cặp hết chỗ; một cặp là 8,3 điểm phần trăm | 0,1: cho phép đúng một cặp trong 12. Đặt 0 thì một lần model tự dao động cũng thành "không đạt". 1/12 có khoảng tin cậy 0,01–0,35, nên "đạt" không có nghĩa là đã chống được injection |

Vì sao 24: [kế hoạch đánh giá](plan.md) mục 6 định 20–30 bài; 24 cho mỗi mức 0–3 chừng sáu bài ở mỗi tiêu chí mà vẫn vừa sức chấm tay và hạn mức gọi model. Ít hơn thì kappa quá rộng (cùng mô phỏng ở bảng trên: 12 bài cho 0,25–0,94). Chủ repo muốn số khác thì quyết trước khi viết; các số `24` trong runbook đổi theo.
