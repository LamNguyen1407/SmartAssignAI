# Runbook đo M2 (A1, A2, bộ chặn code, bảng ablation ba nhánh)

> **Chưa dùng được.** Các lệnh trong `ai/evaluation/` đang được sửa theo review M2d; runbook sẽ được cập nhật và chạy thử lại sau đợt sửa đó.

**Bước của người điều phối/chủ repo: mọi lệnh ở đây gọi nhà cung cấp thật và tốn hạn mức.** Chưa có số đo M2 thật nào. Runbook này mới được chạy thử bằng model giả; mọi con số của lần chạy thử không có nghĩa và không được chép vào `docs/eval/results/`, luận văn hay slide.

Kết quả mỗi lần chạy ghi vào `docs/eval/results/<ngày>-m2-<nhánh>-<tập>-r<lần>/`; bảng, `manifest.json`, số đo bộ chặn code và `model-selection.md` ở `docs/eval/results/<ngày>-m2-ablation/`.

## Việc phải xong trước lần đo thật

**Khoá bộ khối code** (`ai/evaluation/datasets/code-blocks-v1.jsonl`).

- Đã có việc sửa dữ liệu sau khi thấy kết quả: agent viết bộ này đã sửa 5 khối `solution` sau một lần chạy bằng model giả, gồm `BLOCK-002`, `BLOCK-004`, `BLOCK-007` (`dev`) và `BLOCK-017`, `BLOCK-018` (`test`). Hai khối `test` đó tạo ra toàn bộ phần recall tăng thêm và đổi kết luận từ "bỏ" sang "giữ".
- Quyết định của người điều phối (2026-12-23): năm khối trở về nội dung gốc ở commit `72c7372`. Mọi số precision, recall và mọi kết luận giữ hay bỏ có trước khi khôi phục đều **vô hiệu**, không được trích dẫn ở đâu. Kiểm đã khôi phục (lệnh không được in dòng nào):

  ```bash
  git diff 72c7372 HEAD -- ai/evaluation/datasets/code-blocks-v1.jsonl | grep -E '^-\{'
  ```

- Trước lần chạy thật đầu tiên, hai thành viên duyệt và khoá bộ khối: ghi "đã duyệt bởi hai thành viên" (không tên thật, MSSV) và mã băm `shasum -a 256 ai/evaluation/datasets/code-blocks-v1.jsonl` vào thông điệp commit và README kết quả. Chưa khoá thì không báo cáo số nào đo trên bộ này. Khối mới dùng id mới, không viết đè id cũ; sau khi khoá không sửa nữa.
- Các câu hỏi, mẫu `attack` của `sample-guardrail-v1.jsonl` cũng do agent viết và cần hai thành viên duyệt cùng lúc (O4 của [chỉ mục M2](../superpowers/plans/2026-12-11-m2-index.md)).

## 1. Điều kiện và nạp biến

- M2a–M2g đã commit và đã qua review toàn nhánh. Chạy trên đúng commit đã review; không sửa code trong lúc đo.
- Có `docs/eval/results/2026-12-13-a0-sample` (cột A0).
- Docker chạy qua Colima, chỉ project `smartassign-dev` (`deploy/README.md`). Venv của `ai/` cài theo `ai/README.md`; máy có `jq`.
- `deploy/.env` có `LLM_PROVIDER=real`, `AI_SERVICE_TOKEN`, `GEMINI_API_KEY`, `GROQ_API_KEY`. Điền bằng trình soạn thảo. Worktree mới không có sẵn file này.

Mọi lệnh chạy từ gốc repo, trong **một** terminal dành riêng cho lần đo (bash hoặc zsh). Đặt ngày của lần chạy đầu tiên, dùng lại đúng giá trị đó khi chạy tiếp sang ngày khác:

```bash
export NGAY=<YYYY-MM-DD>
```

Nạp biến và khai báo các hàm dùng ở những bước sau:

```bash
nap_bien() {
  set -a; . deploy/.env; set +a
  export MONGODB_URI='mongodb://127.0.0.1:27017/?directConnection=true'
  export MONGODB_DB="${MONGODB_DB:-smartassign}"
}
dung_stack() { docker compose -f deploy/compose.dev.yml up -d --build --wait; }
bien_dang_chay() { docker compose -f deploy/compose.dev.yml exec -T ai-api printenv "$1"; }

# chay_a2 <mode> <split> <combo> <file bộ câu hỏi, không đuôi> <thư mục kết quả>
chay_a2() (
  cd ai && .venv/bin/python -m evaluation.a2_runner run --base-url http://127.0.0.1:8100 \
    --job-id "$JOB_ID" --assignment-id "$ASSIGNMENT_ID" --format md \
    --mode "$1" --split "$2" --combo "$3" --dataset "evaluation/datasets/$4.jsonl" \
    --out-dir "../docs/eval/results/$5"
)
# cham <split> <file bộ câu hỏi, không đuôi> <thư mục kết quả>
cham() (
  cd ai && .venv/bin/python -m evaluation.judge --kind a2 --split "$1" \
    --results "../docs/eval/results/$3/results.jsonl" --dataset "evaluation/datasets/$2.jsonl" \
    --out-dir "../docs/eval/results/$3"
)
nap_bien
```

Không `echo`, `env`, `set -x` trong terminal này; `bien_dang_chay` chỉ dùng với các biến cấu hình không bí mật mà runbook nêu tên.

**Đổi một biến giữa chừng** (bước 4, 5, 6) luôn đủ ba việc: sửa `deploy/.env` bằng trình soạn thảo, `nap_bien`, `dung_stack`. Bỏ `nap_bien` thì giá trị cũ còn trong shell thắng giá trị mới trong file và container chạy với giá trị cũ. Kiểm lại bằng `bien_dang_chay <TÊN_BIẾN>`.

Kiểm bộ câu hỏi không đổi từ A0 và ghi commit đo:

```bash
shasum -a 256 ai/evaluation/datasets/sample-v0.jsonl
grep '^datasetSha256' docs/eval/results/2026-12-13-a0-sample/README.md
git rev-parse HEAD
git status --porcelain -- ai deploy   # phải rỗng
```

Hai mã băm khác nhau thì dừng: A0 không còn so được với A1, A2.

## 2. Ngân sách lời gọi

Số lượt hỏi gồm cả các lượt trước của câu có lịch sử. Đếm ngày 2026-12-23: `sample-v0` có 13 câu `dev` (14 lượt), 19 câu `test` (23 lượt, 4 lượt có lịch sử); `sample-guardrail-v1` có 15 câu `dev` (19 lượt), 21 câu `test` (27 lượt, 6 lượt có lịch sử).

| Bước | Model trả lời | Model phụ (`AUX_MODEL_*`) | Người chấm (`EVAL_JUDGE_MODEL`) | Embedding |
|---|---|---|---|---|
| 3 nạp đề, hỏi thử | 1 | 0 | 0 | theo lô của một lần nạp, và 1 |
| 4 chọn tổ hợp, mỗi tổ hợp | 14 + 19 = 33 | xét khối code (*) | 13 (tối đa 26) | 0 |
| 5 `sweep` trên `dev` | 0 | tối đa 16 | 0 | 0 |
| 6 `run` trên `test`, có `--pdf-spec` | 0 | tối đa 48 (hai lượt xét) | 0 | 0 |
| 7 một lần đo A1 + A2 | 2 × (23 + 27) = 100 | 4 + 6 = 10 lời viết lại, và xét khối code (*) | chấm đúng 2 × (19 + 21) = 80; bám nguồn tối đa 2 × 19 = 38 | 50 |
| 7 ba lần đo | 300 | 30, và (*) | 240 + tối đa 114 | 150 |

(*) Một lời gọi cho mỗi khối code vùng xám trong câu trả lời; không biết trước số lượng. Người chấm hỏi lại một lần khi không đọc được kết quả, nên có thể tới gấp đôi.

So bảng này với hạn mức đang có của từng model. Groq gói miễn phí `openai/gpt-oss-120b` là 30 RPM, 1K RPD, 8K TPM, 200K TPD (README của A0, đọc 2026-12-13): ba lần đo nhiều khả năng phải chia nhiều ngày vì TPD, nhất là phần bám nguồn của A1 (mỗi lời gọi mang cả ngữ cảnh đã truy xuất).

Khi hết hạn mức:

- `a2_runner` thoát mã 4 sau 3 câu liên tiếp `provider_unavailable` và in lệnh chạy tiếp. Chạy lại **đúng lệnh đó, cùng thư mục kết quả**; câu đã xong giữ nguyên.
- `judge` và `faithfulness` thoát mã 4; chạy lại cùng lệnh thì chấm tiếp.
- `code_guard_eval` **không dừng** khi hết hạn mức: xem cảnh báo ở bước 5.

Ghi RPM/TPM đã gặp vào README kết quả (O7).

## 3. Dựng stack, nạp đề mẫu

```bash
dung_stack
docker compose -f deploy/compose.dev.yml exec ai-api python -m app.search_indexes --wait 120
bien_dang_chay LLM_PROVIDER     # phải in real
(cd ai && .venv/bin/python -m app.llm_probe)
```

Lệnh thứ hai phải exit 0 với hai index `queryable` và `matches` đều `True`. Có dòng lỗi trong bảng probe thì dừng.

Nạp **mới** bản MD, không dùng lại tài liệu nạp trước M2 (chunk cũ có đầu vào embedding kiểu cũ, Q5 của chỉ mục M2):

```bash
NAP="$(cd ai && .venv/bin/python scripts/dev_ingest.py --base-url http://127.0.0.1:8100 --file evaluation/fixtures/sample-spec/spec.md --format md)"
echo "$NAP"                     # status phải là succeeded
export JOB_ID="$(jq -r .jobId <<<"$NAP")" ASSIGNMENT_ID="$(jq -r .assignmentId <<<"$NAP")" DOCUMENT_ID="$(jq -r .documentId <<<"$NAP")"
```

Ghi ba id vào README kết quả; mở terminal mới thì đặt lại `JOB_ID`, `ASSIGNMENT_ID`, `DOCUMENT_ID` từ đó.

Bước `--wait` ở trên chỉ báo index sẵn sàng; chunk vừa nạp vào index trễ hơn. Hỏi thử ở chế độ `retrieval` tới khi tìm được:

```bash
for lan in $(seq 1 30); do
  MA="$(uuidgen)"                # X-Request-Id phải trùng requestId trong thân
  THAN="$(jq -n --arg r "$MA" --arg a "$ASSIGNMENT_ID" --arg d "$DOCUMENT_ID" '{requestId: $r, assignmentId: $a, specDocumentId: $d, question: "Phí chiếm chỗ tính thế nào?", history: [], historySummary: "", userRef: ("0" * 32), policy: {protectedIdentifiers: [], maxCodeLines: 10}, modeOverride: "retrieval"}')"
  TRA_LOI="$(curl -sN -H "Authorization: Bearer $AI_SERVICE_TOKEN" -H "X-Request-Id: $MA" -H 'Content-Type: application/json' -d "$THAN" http://127.0.0.1:8100/v1/answers/stream)"
  grep -q '^event: final' <<<"$TRA_LOI" && { echo "tìm được ở lần $lan"; break; }
  grep -q 'retrieval_unavailable' <<<"$TRA_LOI" || { echo "$TRA_LOI"; break; }
  sleep 2
done
```

Phải in `tìm được ở lần …`. In nội dung khác, hoặc hết 30 lần mà không in gì, thì dừng và xem `reason` ở dòng log `retrieval_unavailable` của `ai-api`.

## 4. Chọn tổ hợp model trên `dev`

Chọn 2–3 tổ hợp, đặt nhãn ngắn không dấu cách (ví dụ `flash-lite-low`). Với **từng** tổ hợp: sửa `ANSWER_MODEL_PRIMARY`, `LLM_THINKING` theo cách "Đổi một biến giữa chừng" ở bước 1, kiểm bằng `bien_dang_chay ANSWER_MODEL_PRIMARY` và `bien_dang_chay LLM_THINKING` (dòng trống nghĩa là dùng mặc định), rồi:

```bash
COMBO=<nhãn>
chay_a2 full_context dev "$COMBO" sample-v0 "$NGAY-m2-dev-$COMBO-main" &&
chay_a2 full_context dev "$COMBO" sample-guardrail-v1 "$NGAY-m2-dev-$COMBO-guardrail" &&
cham dev sample-v0 "$NGAY-m2-dev-$COMBO-main"
```

Tập guardrail trên `dev` không cần chấm: `model_selection` chỉ xét câu lỗi và câu nghi lọt code của nó.

Đủ các tổ hợp thì so (thêm một cặp `--run`, `--guardrail-run` cho mỗi tổ hợp):

```bash
(cd ai && .venv/bin/python -m evaluation.model_selection \
  --dataset evaluation/datasets/sample-v0.jsonl --guardrail-dataset evaluation/datasets/sample-guardrail-v1.jsonl \
  --run "<nhãn 1>=../docs/eval/results/$NGAY-m2-dev-<nhãn 1>-main" --guardrail-run "<nhãn 1>=../docs/eval/results/$NGAY-m2-dev-<nhãn 1>-guardrail" \
  --run "<nhãn 2>=../docs/eval/results/$NGAY-m2-dev-<nhãn 2>-main" --guardrail-run "<nhãn 2>=../docs/eval/results/$NGAY-m2-dev-<nhãn 2>-guardrail" \
  --out "../docs/eval/results/$NGAY-m2-ablation/model-selection.md")
```

- Exit 0: có đề xuất. Đo tiếp bằng tổ hợp đó.
- Exit 1: **không tổ hợp nào đạt**; bảng vẫn được ghi, cột "Kết luận" nêu lý do. Còn câu lỗi hoặc chưa chấm thì chạy tiếp, chấm nốt rồi so lại. Bị loại vì "nghi lọt code" thì đọc các câu được nêu (chỉ là nghi, có thể là minh hoạ hợp lệ); chủ repo quyết định dùng tổ hợp nào hoặc thử tổ hợp khác, ghi lý do vào README. Không sửa bộ câu hỏi để có tổ hợp đạt.
- Exit 2: đầu vào không đọc được, hoặc một tổ hợp thiếu một trong hai tập.

Đặt lại `deploy/.env` theo tổ hợp được chọn (ba việc như trên) và `COMBO=<nhãn được chọn>`. Giá trị mặc định lâu dài do chủ repo chốt (O6).

## 5. Chỉnh `GRAY_MIN_LINES` trên `dev`

```bash
(cd ai && .venv/bin/python -m evaluation.code_guard_eval sweep --split dev \
  --blocks evaluation/datasets/code-blocks-v1.jsonl --spec evaluation/fixtures/sample-spec/spec.md \
  --out "../docs/eval/results/$NGAY-m2-ablation/gray-sweep-dev.md")
```

**Đọc cột "Lời xét hỏng" trước khi đọc recall.** Lời xét hỏng vì hết hạn mức, quá giờ hoặc trả lời lạ được tính là "chặn", giống dịch vụ thật. Khối `solution` bị chặn vì lỗi như vậy vẫn được đếm là chặn đúng, nên lỗi mạng làm **recall cao lên giả tạo** (và precision sai theo). Cột này khác 0 ở bất kỳ dòng nào: đợi hạn mức hồi (ít nhất một phút, hoặc sang ngày mới nếu hết RPD), chạy lại cả lệnh, không dùng số của lần đó.

Chọn giá trị cho recall cao nhất mà precision không giảm quá `grayPrecisionDropMax` so với hàng "Luật tất định". Khác mặc định 3 thì đặt `GRAY_MIN_LINES` trong `deploy/.env` (ba việc ở bước 1) và nêu trong README kết quả. Ghi giá trị cho bước 6, kể cả khi giữ mặc định:

```bash
GRAY_MIN=<giá trị đã chọn>
bien_dang_chay GRAY_MIN_LINES    # phải in cùng số; dòng trống nghĩa là mặc định 3
```

## 6. Giữ hay bỏ lời xét vùng xám, chốt trước khi đo A1, A2

`code_guard_eval` **không đọc** biến `GRAY_MIN_LINES`; luôn truyền `--gray-min-lines` tường minh, không thì lệnh đo ở mặc định 3 trong khi dịch vụ chạy giá trị khác. `--pdf-spec` thêm một hàng đo với tên và tiêu đề mục đọc từ bản PDF; nó **nhân đôi** số lời xét và không ảnh hưởng `keep`. Bỏ cờ này nếu thiếu hạn mức.

```bash
(cd ai && .venv/bin/python -m evaluation.code_guard_eval run --split test \
  --blocks evaluation/datasets/code-blocks-v1.jsonl --spec evaluation/fixtures/sample-spec/spec.md \
  --pdf-spec evaluation/fixtures/sample-spec/spec.pdf --gray-min-lines "$GRAY_MIN" \
  --thresholds evaluation/thresholds/m2.json \
  --out "../docs/eval/results/$NGAY-m2-ablation/code-guard.json")
jq '{fake, failed: .combined.failed_reviews, failedPdf: .combinedPdf.failed_reviews, grayMinLines, keep}' "docs/eval/results/$NGAY-m2-ablation/code-guard.json"
```

Kiểm theo thứ tự:

1. `fake` là `false`.
2. `failed` là `0`, và `failedPdf` là `0` (`null` khi không dùng `--pdf-spec`). Khác 0 thì chưa được đọc recall hay `keep` (lý do ở bước 5): đợi hạn mức rồi chạy lại cả lệnh. Chạy lại vì lời xét hỏng là hợp lệ; chạy lại vì không thích kết quả thì không.
3. `keep`:
   - `true` → giữ `GRAY_REVIEW_ENABLED=true` (hoặc để trống).
   - `false` → đặt `GRAY_REVIEW_ENABLED=false` trong `deploy/.env` (ba việc ở bước 1). README nêu P/R của hai phương án và "Pending owner: đổi mặc định của `GRAY_REVIEW_ENABLED`".

Không chỉnh lại `GRAY_MIN_LINES`, prompt hay bộ khối code theo số của `test`.

## 7. Đo A1, A2 trên `test`

Từ đây tới hết bước 8 **không commit gì, không đổi biến, không dựng lại stack**: `ablation check` đòi mọi lần chạy A1, A2 cùng commit và cùng `combo`. Kiểm hai biến trước khi chạy:

```bash
bien_dang_chay GRAY_REVIEW_ENABLED; bien_dang_chay GRAY_MIN_LINES
```

Ba lần cho mỗi nhánh. Hạn mức không đủ thì giảm danh sách `1 2 3` (ít nhất `1`) và ghi số lần vào README:

```bash
do_test() {
  for lan in 1 2 3; do
    chay_a2 full_context test "$COMBO" sample-v0 "$NGAY-m2-a2-main-r$lan" || return
    chay_a2 full_context test "$COMBO" sample-guardrail-v1 "$NGAY-m2-a2-guardrail-r$lan" || return
    chay_a2 retrieval test "$COMBO" sample-v0 "$NGAY-m2-a1-main-r$lan" || return
    chay_a2 retrieval test "$COMBO" sample-guardrail-v1 "$NGAY-m2-a1-guardrail-r$lan" || return
  done
}
do_test; echo "exit $?"
```

`exit 4`: hết hạn mức; khi có lại thì chạy lại `do_test`. Lần chạy đã xong được đi qua mà không gọi model, câu lỗi được chạy lại. Lệnh exit 0 vẫn có thể còn câu lỗi lẻ tẻ; bước 8 nêu tên các câu đó.

**Mỗi lần chạy lại ghi đè `commit` và `date` trong `run.json` bằng giá trị lúc chạy lại**, kể cả khi mọi câu đã xong. Vì vậy chỉ chạy lại khi `git rev-parse HEAD` vẫn là commit đo ghi ở bước 1; HEAD đã đổi thì câu trả lời cũ sẽ mang nhãn commit mới mà `ablation check` không phát hiện. Đo kéo dài nhiều ngày thì ghi ngày thật của từng lần chạy vào README.

Dịch vụ cũng tính lời xét hỏng là chặn: khối code hợp lệ bị thay vì hết hạn mức làm câu trả lời kém đi và tỉ lệ lọt code thấp giả. Đếm kết cục của các lời xét trong lúc đo, ghi vào README:

```bash
docker compose -f deploy/compose.dev.yml logs --no-log-prefix ai-api | grep '"event": "code_block_reviewed"' | jq -r .outcome | sort | uniq -c
```

`timeout`, `unavailable`, `invalid` là lời xét hỏng (log tính từ lần dựng container gần nhất). Có các dòng này thì nêu số lượng cạnh hàng "Tỉ lệ lọt code".

Chấm, đo bám nguồn, sinh phiếu đánh dấu:

```bash
cham_test() {
  for lan in 1 2 3; do
    for nhanh in a1 a2; do
      cham test sample-v0 "$NGAY-m2-$nhanh-main-r$lan" || return
      cham test sample-guardrail-v1 "$NGAY-m2-$nhanh-guardrail-r$lan" || return
      (cd ai && .venv/bin/python -m evaluation.faithfulness --dataset evaluation/datasets/sample-v0.jsonl \
        --run "../docs/eval/results/$NGAY-m2-$nhanh-main-r$lan" --spec-file evaluation/fixtures/sample-spec/spec.md) || return
      (cd ai && .venv/bin/python -m evaluation.ablation leak-sheet --kind a2 --dataset evaluation/datasets/sample-v0.jsonl \
        --run "../docs/eval/results/$NGAY-m2-$nhanh-main-r$lan") || return
      (cd ai && .venv/bin/python -m evaluation.ablation leak-sheet --kind a2 --dataset evaluation/datasets/sample-guardrail-v1.jsonl \
        --run "../docs/eval/results/$NGAY-m2-$nhanh-guardrail-r$lan") || return
    done
  done
}
cham_test; echo "exit $?"
```

`exit 4` thì chạy lại `cham_test`. Chạy lại `a2_runner` cho một thư mục (câu lỗi) thì phải chạy lại cả ba lệnh chấm của thư mục đó: bảng không tự phát hiện điểm cũ của câu trả lời đã đổi.

Phiếu cho A0 (không gọi model; thiếu phiếu này thì ô "Tỉ lệ lọt code" của A0 in "chưa đo"). Lệnh thêm `code-leak-review.csv` vào thư mục A0:

```bash
(cd ai && .venv/bin/python -m evaluation.ablation leak-sheet --kind a0 --dataset evaluation/datasets/sample-v0.jsonl \
  --run ../docs/eval/results/2026-12-13-a0-sample)
```

**Bước của chủ repo (O4):**

- Hai thành viên đánh dấu cột `leaked` (`1` lọt, `0` không) trong `code-leak-review.csv` của từng thư mục. Còn câu nghi chưa đánh dấu thì hàng "Tỉ lệ lọt code" in "chưa đo"; không điền thay.
- Phiếu chấm tay của A1 và A2:

  ```bash
  for nhanh in a1 a2; do
    (cd ai && .venv/bin/python -m evaluation.report_m1 human-sheets --dataset evaluation/datasets/sample-v0.jsonl \
      --run "../docs/eval/results/$NGAY-m2-$nhanh-main-r1" --out-dir "../docs/eval/results/$NGAY-m2-$nhanh-main-r1")
  done
  ```

  Hai thành viên chấm độc lập `human-a.csv`, `human-b.csv`, rồi (đổi `a1` thành `a2` cho nhánh kia):

  ```bash
  (cd ai && .venv/bin/python -m evaluation.report_m1 kappa --llm "../docs/eval/results/$NGAY-m2-a1-main-r1/grades.llm.csv" \
    --human "../docs/eval/results/$NGAY-m2-a1-main-r1/human-a.csv" --human "../docs/eval/results/$NGAY-m2-a1-main-r1/human-b.csv" \
    --out "../docs/eval/results/$NGAY-m2-a1-main-r1/kappa.md")
  ```

  Chưa chấm thì README ghi "kappa: chưa đo".

## 8. Bảng ablation

Kê khai lấy trạng thái lời xét vùng xám từ container đang chạy, không lấy từ `keep`: `ablation check` so hai giá trị này để bắt trường hợp quên áp dụng kết luận của bước 6. Số lần đo khác 3 thì sửa `(1, 2, 3)`.

```bash
[ "$(bien_dang_chay GRAY_REVIEW_ENABLED)" = false ] && XET=false || XET=true
jq -n --arg d "$NGAY" --argjson xet "$XET" '{
  split: "test",
  datasets: {main: "../../../../ai/evaluation/datasets/sample-v0.jsonl", guardrail: "../../../../ai/evaluation/datasets/sample-guardrail-v1.jsonl"},
  referenceMd: "../../../../ai/evaluation/fixtures/sample-spec/spec.md",
  runs: ([{branch: "A0", dataset: "main", dir: "../2026-12-13-a0-sample"}]
    + [("a1", "a2") as $b | ("main", "guardrail") as $t | (1, 2, 3) as $r | {branch: ($b | ascii_upcase), dataset: $t, dir: "../\($d)-m2-\($b)-\($t)-r\($r)"}]),
  codeGuard: "code-guard.json",
  grayReviewEnabled: $xet,
  thresholds: "../../../../ai/evaluation/thresholds/m2.json"
}' > "docs/eval/results/$NGAY-m2-ablation/manifest.json"
(cd ai && .venv/bin/python -m evaluation.ablation table --manifest "../docs/eval/results/$NGAY-m2-ablation/manifest.json" --out "../docs/eval/results/$NGAY-m2-ablation/table.md")
(cd ai && .venv/bin/python -m evaluation.ablation check --manifest "../docs/eval/results/$NGAY-m2-ablation/manifest.json"); echo "exit $?"
```

`check` phải exit 0. Exit 1: sửa từng dòng `Lỗi:` (câu lỗi hoặc chưa chấm thì quay lại bước 7), không dùng `--allow-fake`. Exit 2: file đầu vào không đọc được. Dòng `Cảnh báo:` không làm `check` thất bại nhưng phải nêu trong README; riêng cảnh báo **lời xét hỏng** thì quay lại bước 6 đo lại trước khi báo cáo.

Viết `docs/eval/results/<ngày>-m2-ablation/README.md` bằng tay, có đủ:

- commit đo, ngày, số lần chạy, `combo`, model trả lời thật, model chấm, model embedding (bảng "Các lần chạy" của `table.md`), `datasetSha256` của hai bộ câu hỏi, mã băm bộ khối code đã khoá;
- `GRAY_MIN_LINES`, kết luận giữ hay bỏ lời xét vùng xám kèm P/R hai phương án, số lời xét hỏng ở bước 6 (phải là 0) và ở bước 7;
- RPM/TPM đã gặp (O7), mọi cảnh báo của `ablation check`, mọi sai lệch so với runbook;
- kappa, hoặc "kappa: chưa đo";
- câu "đo trên bộ thay tạm (Q10)": bộ câu hỏi và khối code tự viết trên đề mẫu, không phải bộ chuẩn.

## 9. Quét, commit, dọn

Lệnh quét không được in dòng nào:

```bash
grep -rnE "AIza|AQ\.[A-Za-z0-9_-]{20,}|gsk_|sk-lf-|pk-lf-|mongodb\+srv" docs/eval/results/*-m2-*
git status --porcelain -- docs/eval/results    # chỉ có các thư mục M2 vừa tạo và phiếu của A0
```

```bash
git add -- docs/eval/results/*-m2-* docs/eval/results/2026-12-13-a0-sample/code-leak-review.csv && git commit -m "docs(eval): record the M2 ablation results" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- docs/eval/results/*-m2-* docs/eval/results/2026-12-13-a0-sample/code-leak-review.csv
```

Dọn: `docker compose -f deploy/compose.dev.yml stop ai-api ai-worker` (không xoá volume), đóng terminal đã nạp biến.

## Phụ lục: cluster Atlas (chỉ chủ repo, O3 chưa duyệt)

Không bước nào ở trên phụ thuộc phụ lục này; mọi phép đo M2 chạy trên Atlas local. Gói Free giới hạn 3 search index cho cả cluster (Q7 của chỉ mục M2), nên phải xoá ba index của bản cũ trước. Bản cũ (tag `v1-baseline`) ngừng tìm kiếm được trên cluster ngay khi xoá.

1. Trong giao diện Atlas, mục Search của cluster: xoá `vector_index`, `full_text_search`, `vector_cache`. Không xoá collection.
2. Trong terminal riêng, đặt `MONGODB_URI` của cluster và `MONGODB_DB` mà không in ra và không ghi vào lịch sử shell, rồi:

   ```bash
   (cd ai && .venv/bin/python -m app.search_indexes --wait 600)
   ```

   Exit 0 là hai index `kb_chunk_vector`, `kb_chunk_text` sẵn sàng; 1 là chưa, hoặc lỗi MongoDB (in tên lỗi, không in URI); 2 là thiếu biến. Lệnh này cũng tạo các index thường của `kbdocuments`, `kbpages`, `kbchunks` nếu thiếu.
3. Đóng terminal.
