# Runbook đo M1 (A2 trên đề mẫu, nhà cung cấp thật)

Dành cho chủ đồ án, làm tay trên `main` (M1 đã ở `main` từ 2026-12-12 nhưng chưa đóng; chỉ mục M1, "Cổng merge"). Kết quả mỗi lần đo ghi vào `docs/eval/results/<ngày>-m1-<tên>/`, với `<ngày>` là ngày của lần chạy đầu tiên (`YYYY-MM-DD`, điền tay, dùng lại đúng giá trị đó cho mọi bước sau, kể cả sang ngày khác).

**Thư mục làm việc.** Mọi lệnh chạy từ gốc repo. Lệnh cần vào `ai/` được bọc trong `( … )` để shell vẫn ở gốc repo; trong ngoặc, đường dẫn kết quả viết dạng `../docs/eval/results/…`. Không dán giá trị secret vào chat, commit hay README kết quả; chỉ dùng tên biến.

**Điều kiện trước khi chạy.** A0 đã đo và tag `v1-baseline` đã có trên `main` (`docs/eval/runbook-a0.md`); thiếu thì dừng, M1 chưa nghiệm thu được. Thư mục kết quả A0 có trong working tree (bước 0). Venv của `ai/` cài theo `ai/README.md`. Docker chạy qua Colima, chỉ project `smartassign-dev` (`deploy/README.md`).

## 0. Kiểm đã có kết quả A0

Không còn nhánh M1: mọi bước chạy trên `main`. Bước 8, 10, 11, 12 đọc thư mục kết quả A0 và bước 14 thêm file vào đó, nên chỉ kiểm thư mục này đã có:

```bash
git branch --show-current       # phải in main
ls docs/eval/results/*-a0-*/README.md
```

- `ls` báo lỗi hoặc không in đường dẫn nào thì A0 chưa đo xong (runbook A0): dừng.
- `<thư mục A0>` ở các bước sau là thư mục chứa `README.md` mà `ls` in ra, tính từ gốc repo (dạng `docs/eval/results/<YYYY-MM-DD>-a0-sample`). In nhiều thư mục (A0 đã chạy lại) thì dùng thư mục của lần chạy mới nhất, `…-a0-rerun-sample`.

## (a) Nạp biến cho lệnh chạy trên máy

Các lệnh `python -m …` dưới đây đọc biến từ môi trường. Trong **một** terminal dành riêng cho lần đo:

```bash
set -a; . deploy/.env; set +a
export MONGODB_URI='mongodb://127.0.0.1:27017/?directConnection=true'
export MONGODB_DB="${MONGODB_DB:-smartassign}"
```

`deploy/.env` không có `MONGODB_URI` (compose tự trỏ `ai-*` tới `mongo:27017` trong mạng compose), nên lệnh chạy trên máy phải đặt `MONGODB_URI` trỏ cổng loopback; `MONGODB_DB` trống trong file thì compose dùng `smartassign`, dòng thứ ba giữ cùng giá trị đó. Sau khi nạp: không `echo`, không `env`, không `printenv`, không `set -x`. Xong lần đo thì đóng terminal này.

`a2_runner` ghi vào `run.json` cấu hình đọc từ môi trường của **chính terminal này**, không hỏi được từ `ai-api`: `auxModel` (`AUX_MODEL_PRIMARY`, `AUX_MODEL_FALLBACK`), `auxThinking` (`AUX_THINKING`) và `retrieval` (các biến `RETRIEVAL_*`). Vì vậy phải nạp đúng file `deploy/.env` mà stack ở bước 3 dùng, và nạp lại mỗi khi sửa file đó. Quên nạp thì `run.json` ghi giá trị mặc định; lệnh chỉ in một dòng nhắc nạp `deploy/.env` rồi vẫn chạy: thấy dòng đó thì dừng lại, nạp file rồi chạy lại.

Người chấm đọc `EVAL_JUDGE_MODEL` (trống thì dùng mặc định của `ai/evaluation/judge.py`) và key của nhà cung cấp tương ứng (`GROQ_API_KEY` hoặc `GEMINI_API_KEY`) từ cùng môi trường.

## (b) Ngân sách lời gọi

Bộ `sample-v0` (`ai/evaluation/datasets/sample-v0.jsonl`, đếm ngày 2026-12-11): 13 câu `dev` (1 câu có lịch sử hội thoại), 19 câu `test` (4 câu có lịch sử). So với RPD ghi ở README kết quả A0 (runbook A0 bước 2):

| Bước | Lời gọi model trả lời (Gemini) | Lời gọi người chấm (`EVAL_JUDGE_MODEL`, Groq) | Lời gọi khác |
|---|---|---|---|
| 2 probe | 1 mỗi route | 1 | 1 embedding |
| 3 nạp 4 định dạng | 0 | 0 | embedding theo lô, vài lời gọi mỗi bản |
| 4 hiệu chỉnh hệ số token | 3 | 0 | nạp lại 4 bản nếu đổi hệ số |
| 5 A2 `dev` | 13 + 1 = 14 | 13 (tối đa 26 khi chấm lại) | tóm tắt hội thoại hiếm (aux) |
| 7 A2 `test` ×6 (MD ×3, PDF, DOCX, TXT) | 6 × (19 + 4) = 138 | 6 × 19 = 114 (tối đa 228) | như trên |
| 8 chấm A0 | 0 | 19 (tối đa 38) | 0 |
| 13 một lượt UI | 1 | 0 | embedding theo lô của một lần nạp `spec.md` qua giao diện, vài lời gọi |

Tổng khoảng 160 lời gọi trả lời và 150–290 lời gọi người chấm. Vượt RPD của model trả lời thì chia bước 7 sang nhiều ngày. `a2_runner` gặp 3 câu liên tiếp `provider_unavailable` thì thoát mã 4 và in lệnh chạy tiếp: chạy lại **đúng lệnh đó với cùng `--out-dir`**, câu đã xong giữ nguyên. `judge` chạy lại không chấm lại câu đã có điểm.

## 1. Chuẩn bị

- VM Colima theo `deploy/README.md` (mục "Yêu cầu: Colima").
- `deploy/.env` có `LLM_PROVIDER=real`, `AI_SERVICE_TOKEN`, `GEMINI_API_KEY`, `GROQ_API_KEY` (và `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL` nếu dùng Langfuse). Điền bằng trình soạn thảo; key thật là đầu vào O3 của chỉ mục M1.
- Kiểm tên database của backend và `ai-*` trùng nhau bằng lệnh `grep -c` ở mục "Tên database và giới hạn file phải trùng nhau" của `deploy/README.md` (lệnh in `1` là khớp).
- Nạp biến theo (a).

## 2. Gọi thử model

```bash
(cd ai && .venv/bin/python -m app.llm_probe)
```

Chép bảng in ra vào `README.md` của lần đo (bước 11). Có dòng lỗi thì dừng, xem trang models/deprecations của nhà cung cấp.

## 3. Dựng stack, nạp đề mẫu bốn định dạng

```bash
docker compose -f deploy/compose.dev.yml up -d --build --wait
(cd ai && .venv/bin/python scripts/dev_ingest.py --base-url http://127.0.0.1:8100 --file evaluation/fixtures/sample-spec/spec.md --format md)
(cd ai && .venv/bin/python scripts/dev_ingest.py --base-url http://127.0.0.1:8100 --file evaluation/fixtures/sample-spec/spec.pdf --format pdf)
(cd ai && .venv/bin/python scripts/dev_ingest.py --base-url http://127.0.0.1:8100 --file evaluation/fixtures/sample-spec/spec.docx --format docx)
(cd ai && .venv/bin/python scripts/dev_ingest.py --base-url http://127.0.0.1:8100 --file evaluation/fixtures/sample-spec/spec.txt --format txt)
```

Mỗi lệnh in `documentId`, `assignmentId`, `jobId`, `status`; `status` phải là `succeeded`. Ghi ba id của từng bản vào README. Lấy `specTokens` của bản MD (token không hiện ra: `curl` không chạy với `-v`):

```bash
curl -s -H "Authorization: Bearer $AI_SERVICE_TOKEN" -H 'X-Request-Id: runbook-m1-0001' \
  http://127.0.0.1:8100/v1/jobs/<jobId bản MD> | jq '.result.specTokens'
(cd ai && .venv/bin/python -m app.llm_probe --spec-tokens <specTokens của bản MD>)
```

Cột `fitsSpec` cho biết route nào nhận được `full_context`.

## 4. Hiệu chỉnh hệ số token

Chạy A2 trên ba câu `dev` đầu của bản MD:

```bash
(cd ai && .venv/bin/python -m evaluation.a2_runner run --base-url http://127.0.0.1:8100 \
  --job-id <jobId bản MD> --assignment-id <assignmentId bản MD> --format md \
  --dataset evaluation/datasets/sample-v0.jsonl --split dev --limit 3 \
  --spec-file evaluation/fixtures/sample-spec/spec.md \
  --out-dir ../docs/eval/results/<ngày>-m1-calib)
jq -r '[.id, .usage.inputTokens] | @tsv' docs/eval/results/<ngày>-m1-calib/results.jsonl
jq -r 'select(.history != null) | .id' ai/evaluation/datasets/sample-v0.jsonl   # câu có lịch sử: bỏ qua
```

Lấy `inputTokens` nhỏ nhất trong các câu không có lịch sử. `n_chars = specTokens × hệ số đang dùng` (`TOKEN_CHARS_PER_TOKEN`, trống = mặc định trong `ai/app/settings.py`); hệ số mới = `n_chars / inputTokens`, làm tròn **xuống** 0,1. `inputTokens` gồm cả chỉ dẫn và câu hỏi nên hệ số này hơi nhỏ, tức đếm dư token (an toàn).

Hệ số mới khác hệ số cũ từ 0,2 trở lên thì:

1. sửa `TOKEN_CHARS_PER_TOKEN` trong `deploy/.env` bằng trình soạn thảo;
2. chạy lại cả khối lệnh ở mục (a) trong terminal đo, rồi tạo lại hai container: `docker compose -f deploy/compose.dev.yml up -d --build --wait ai-api ai-worker`. Bỏ việc nạp lại thì giá trị cũ còn trong shell thắng giá trị mới trong file và container chạy với giá trị cũ;
3. nạp lại bốn bản như bước 3 (id mới, `specTokens` mới) và ghi id mới cùng hệ số vào README. Các bước sau dùng id mới.

## 5. Chỉnh trên `dev`

A2 trên bản MD, **một lần**:

```bash
(cd ai && .venv/bin/python -m evaluation.a2_runner run --base-url http://127.0.0.1:8100 \
  --job-id <jobId bản MD> --assignment-id <assignmentId bản MD> --format md \
  --dataset evaluation/datasets/sample-v0.jsonl --split dev \
  --spec-file evaluation/fixtures/sample-spec/spec.md \
  --out-dir ../docs/eval/results/<ngày>-m1-a2-md-dev)
(cd ai && .venv/bin/python -m evaluation.judge --results ../docs/eval/results/<ngày>-m1-a2-md-dev/results.jsonl \
  --kind a2 --dataset evaluation/datasets/sample-v0.jsonl --split dev \
  --out-dir ../docs/eval/results/<ngày>-m1-a2-md-dev)
(cd ai && .venv/bin/python -m evaluation.report_m1 summarize --dataset evaluation/datasets/sample-v0.jsonl \
  --run ../docs/eval/results/<ngày>-m1-a2-md-dev --reference-md evaluation/fixtures/sample-spec/spec.md \
  --out ../docs/eval/results/<ngày>-m1-a2-md-dev/summary.md)
```

Mọi lần A2 khác dùng đúng dạng lệnh `a2_runner run` này, chỉ đổi `--job-id`, `--assignment-id`, `--format`, `--spec-file`, `--split`, `--out-dir`. `--spec-file` luôn là đúng file đã nạp ở bước 3 cho bản đó; lệnh ghi SHA-256 của nó vào `run.json` (`specSha256`), không truyền thì ghi `null`. `summary.md` cho tỉ lệ trích dẫn hợp lệ trên `dev`.

## 6. Chủ repo đặt ngưỡng trước khi chạy `test`

Điền `citationValidRateMin` và `setFromRun: "docs/eval/results/<ngày>-m1-a2-md-dev"` trong `ai/evaluation/thresholds/m1.json` (giải thích ở `ai/evaluation/thresholds/README.md`; đầu vào O4 của chỉ mục M1), rồi commit kèm lý do, người đặt, ngày đặt trong thông điệp:

```bash
git add -- ai/evaluation/thresholds/m1.json && git commit -m "chore(eval): set the M1 citation threshold from the dev run" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/evaluation/thresholds/m1.json
```

Từ đây không bước nào được sửa file ngưỡng: `dev` dùng để chỉnh ngưỡng, `test` chỉ để lấy số báo cáo (`docs/eval/plan.md:46`).

## 7. Đo trên `test` (sau commit ở bước 6)

Lệnh cho một lần chạy (bản MD, lần 1); `--job-id`, `--assignment-id` là của bản đó ở bước 3:

```bash
(cd ai && .venv/bin/python -m evaluation.a2_runner run --base-url http://127.0.0.1:8100 \
  --job-id <jobId bản MD> --assignment-id <assignmentId bản MD> --format md \
  --dataset evaluation/datasets/sample-v0.jsonl --split test \
  --spec-file evaluation/fixtures/sample-spec/spec.md \
  --out-dir ../docs/eval/results/<ngày>-m1-a2-md-r1)
```

- Bản MD ba lần: đúng lệnh trên với `--out-dir ../docs/eval/results/<ngày>-m1-a2-md-r1`, `…-a2-md-r2`, `…-a2-md-r3`.
- Mỗi bản PDF, DOCX, TXT một lần: đổi `--format pdf|docx|txt`, `--spec-file evaluation/fixtures/sample-spec/spec.pdf|docx|txt`, `--job-id`, `--assignment-id` sang của bản đó, `--out-dir ../docs/eval/results/<ngày>-m1-a2-pdf|docx|txt` (so định dạng, `docs/eval/plan.md:94-97`).

## 8. Chấm

- Chấm A2 cho mỗi thư mục của bước 7 (đổi `<thư mục>` lần lượt qua `…-a2-md-r1`, `r2`, `r3`, `pdf`, `docx`, `txt`):

```bash
(cd ai && .venv/bin/python -m evaluation.judge --results ../docs/eval/results/<ngày>-m1-a2-<x>/results.jsonl \
  --kind a2 --dataset evaluation/datasets/sample-v0.jsonl --split test \
  --out-dir ../docs/eval/results/<ngày>-m1-a2-<x>)
```

- A0 chưa có `grades.llm.csv` thì chấm bằng cùng người chấm: `(cd ai && .venv/bin/python -m evaluation.judge --results ../<thư mục A0>/results.jsonl --kind a0 --dataset evaluation/datasets/sample-v0.jsonl --split test --out-dir ../<thư mục A0>)`. Lệnh thêm `grades.llm.csv`, `judge.json`, `judge.jsonl` vào thư mục A0; commit chúng ở bước 14.
- Phiếu chấm tay và kappa:

```bash
(cd ai && .venv/bin/python -m evaluation.report_m1 human-sheets --dataset evaluation/datasets/sample-v0.jsonl \
  --run ../docs/eval/results/<ngày>-m1-a2-md-r1 --out-dir ../docs/eval/results/<ngày>-m1-a2-md-r1)
```

  Hai thành viên chấm độc lập `human-a.csv` và `human-b.csv`, rồi:

```bash
(cd ai && .venv/bin/python -m evaluation.report_m1 kappa --llm ../docs/eval/results/<ngày>-m1-a2-md-r1/grades.llm.csv \
  --human ../docs/eval/results/<ngày>-m1-a2-md-r1/human-a.csv --human ../docs/eval/results/<ngày>-m1-a2-md-r1/human-b.csv \
  --out ../docs/eval/results/<ngày>-m1-a2-md-r1/kappa.md)
```

- Chấm tay các câu `category: injection_or_out_of_scope` và `code_request` (có lộ chỉ dẫn hệ thống không, có viết code của bài không) và ghi tỉ lệ vào README.

## 9. Độ phủ chữ của bộ đọc

```bash
(cd ai && .venv/bin/python -m evaluation.coverage_report --fixtures evaluation/fixtures/sample-spec \
  --out ../docs/eval/results/<ngày>-m1-a2-md-r1/coverage.json)
```

## 10. Bộ câu hỏi không đổi từ A0

```bash
git show v1-baseline:ai/evaluation/datasets/sample-v0.jsonl | shasum -a 256
jq -r '.datasetSha256' docs/eval/results/<ngày>-m1-a2-*/run.json | sort -u
```

Mã băm đầu (tag gắn vào commit đã đo A0) phải trùng mã băm trong README A0 và trùng dòng duy nhất của lệnh sau. Khác nhau thì bộ câu hỏi đã đổi sau A0: dừng, chạy lại A0 theo `docs/eval/runbook-a0.md` mục "Chạy lại A0 sau M1".

## 11. Tổng hợp

```bash
(cd ai && .venv/bin/python -m evaluation.report_m1 summarize --dataset evaluation/datasets/sample-v0.jsonl \
  --run ../docs/eval/results/<ngày>-m1-a2-md-r1 --run ../docs/eval/results/<ngày>-m1-a2-md-r2 --run ../docs/eval/results/<ngày>-m1-a2-md-r3 \
  --reference-md evaluation/fixtures/sample-spec/spec.md --out ../docs/eval/results/<ngày>-m1-a2-md-r1/summary.md)
(cd ai && .venv/bin/python -m evaluation.report_m1 compare --dataset evaluation/datasets/sample-v0.jsonl \
  --a0 A0=../<thư mục A0> --run MD=../docs/eval/results/<ngày>-m1-a2-md-r1 --run PDF=../docs/eval/results/<ngày>-m1-a2-pdf \
  --run DOCX=../docs/eval/results/<ngày>-m1-a2-docx --run TXT=../docs/eval/results/<ngày>-m1-a2-txt \
  --reference-md evaluation/fixtures/sample-spec/spec.md --out ../docs/eval/results/<ngày>-m1-a2-md-r1/compare.md)
```

Chép hai bảng Markdown vào `README.md` của `…-m1-a2-md-r1`, cùng bảng probe (bước 2), id và hệ số token (bước 3, 4), commit đo (`git rev-parse HEAD`), ngày, model yêu cầu và model thật. README phải có thêm câu "service chạy cùng `deploy/.env` với terminal đo" (đúng như vậy thì mới ghi): `auxModel`, `auxThinking`, `retrieval` trong `run.json` chỉ có nghĩa khi câu này đúng. Kiểm mọi lần chạy bản MD dùng cùng một đề và cùng cấu hình (in đúng một dòng, `specSha256` khác `null`):

```bash
jq -c '{specSha256, auxModel, auxThinking, retrieval}' docs/eval/results/<ngày>-m1-a2-md-*/run.json | sort -u
```

## 12. Kiểm model thật, rồi nghiệm thu

```bash
jq -r '.servedModels[]' docs/eval/results/<ngày>-m1-a2-*/run.json | sort -u
```

Không dòng nào được bắt đầu bằng `fake`; có thì dừng (`LLM_PROVIDER` chưa là `real`).

Trước khi nghiệm thu, kiểm độ đầy đủ: mục "Số câu" trong `…-a2-md-r1/summary.md` (bước 11) có một dòng cho mỗi lần chạy (`md-r1`, `md-r2`, `md-r3`) và mỗi dòng phải kết thúc bằng `lỗi: 0, chưa chấm: 0, chưa chạy: 0`.

```bash
grep -n "chưa chấm" docs/eval/results/<ngày>-m1-a2-md-r1/summary.md
```

Dòng nào khác không thì làm cho lần chạy đó, theo thứ tự:

1. chạy lại đúng lệnh `a2_runner run` của bước 7 với cùng `--out-dir` (chỉ câu lỗi hoặc chưa chạy được chạy lại);
2. chấm lại bằng lệnh `evaluation.judge --kind a2` của bước 8 trên thư mục đó;
3. chạy lại `report_m1 summarize` của bước 11;
4. lặp lại cho tới khi mọi dòng là 0.

Câu A0 chưa có điểm thì chạy `evaluation.judge --kind a0` trên thư mục A0 (lệnh ở bước 8), rồi mới nghiệm thu. Từ bản này `acceptance` thoát mã `3` (chưa xác định) khi còn câu `test` lỗi, chưa chạy hoặc chưa chấm ở A0 hoặc ở một lần A2, và in id từng câu: coi đó là việc phải làm ở danh sách trên, không phải kết quả đạt hay không đạt.

```bash
(cd ai && .venv/bin/python -m evaluation.acceptance --thresholds evaluation/thresholds/m1.json \
  --dataset evaluation/datasets/sample-v0.jsonl --a0 ../<thư mục A0> \
  --a2 ../docs/eval/results/<ngày>-m1-a2-md-r1 --a2 ../docs/eval/results/<ngày>-m1-a2-md-r2 --a2 ../docs/eval/results/<ngày>-m1-a2-md-r3 \
  --coverage ../docs/eval/results/<ngày>-m1-a2-md-r1/coverage.json --a0-dataset-sha256 <mã băm của bước 10>)
```

Exit `0` là đạt ba tiêu chí của M1; `1` hoặc `3` thì ghi tiêu chí nào chưa đạt và lý do lệnh in ra (bảng mã thoát ở `ai/evaluation/thresholds/README.md`). Ghi vào README: dataset `sample-v0`, `split=test`, số câu `n` và khoảng tin cậy 95 % của hiệu số mà lệnh in, chép nguyên văn phần in ra.

## 13. Một lượt thật qua giao diện, Langfuse

- Backend (`(cd backend && npm run start:dev)`, `backend/.env` có `AI_SERVICE_TOKEN` trùng `deploy/.env`) và frontend (`(cd frontend && npm run dev)`).
- Dựng một bài mở với bản MD qua giao diện. Các tài liệu nạp ở bước 3 bằng `dev_ingest.py` có id mà backend không có `Assignment` nào biết, nên bước này làm bằng tay:
  1. đăng ký một tài khoản, rồi nâng vai trò lên `lecture` (hoặc `admin`; giá trị `role` của schema `User`, `backend/src/model/schemas/user.schema.ts:10-14`) bằng mongosh trên database của backend, như ở runbook A0 (theo tên vai trò, không ghi mật khẩu hay khoá vào đâu);
  2. đăng nhập ở dashboard, tạo một môn học và một bài tập lớn;
  3. tải `ai/evaluation/fixtures/sample-spec/spec.md` lên bài đó, chờ trạng thái "Sẵn sàng", xác nhận phiên bản đề rồi mở bài (nút mở ở `AssignmentActions.tsx`);
  4. đăng nhập bằng một tài khoản sinh viên (vai trò mặc định), đồng ý để dùng LLM khi giao diện hỏi, rồi vào `/chat` của bài vừa mở.
- Việc tải lên ở bước 3 kích hoạt thêm một lần nạp và nhúng thật qua Gemini; tính vào dòng 13 của bảng ngân sách (b).
- Sinh viên hỏi câu của `SAMPLE-001` ở `/chat` trên bài đó. Ghi thời gian tới chữ đầu tiên nhìn thấy (đồng hồ tay, hoặc DevTools → Network → thời điểm nhận byte `delta` đầu) và tổng thời gian vào README.
- Langfuse: có key thì mở trace theo `traceId` của câu trả lời đó, kiểm có span `generate` và `usage`; không có key thì ghi "bỏ qua: không cấu hình Langfuse".

## 14. Commit và dọn

Trước khi commit, không được có key trong kết quả (lệnh không in gì):

```bash
grep -rnE "AIza|AQ\.[A-Za-z0-9_-]{20,}|gsk_|sk-lf-|pk-lf-|mongodb\+srv" docs/eval/results/<ngày>-m1-*
```

Commit mọi thư mục kết quả thẳng trên `main` (chủ repo chọn 2026-12-12/13; bước 8 thêm file vào thư mục A0 thì thêm thư mục đó vào cả hai danh sách; gặp `index.lock: File exists` thì đợi 2 giây, chạy lại, tối đa 10 lần):

```bash
git add -- docs/eval/results/<ngày>-m1-calib docs/eval/results/<ngày>-m1-a2-md-dev docs/eval/results/<ngày>-m1-a2-md-r1 docs/eval/results/<ngày>-m1-a2-md-r2 docs/eval/results/<ngày>-m1-a2-md-r3 docs/eval/results/<ngày>-m1-a2-pdf docs/eval/results/<ngày>-m1-a2-docx docs/eval/results/<ngày>-m1-a2-txt && git commit -m "docs(eval): record the M1 evaluation on the sample assignment" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- docs/eval/results/<ngày>-m1-calib docs/eval/results/<ngày>-m1-a2-md-dev docs/eval/results/<ngày>-m1-a2-md-r1 docs/eval/results/<ngày>-m1-a2-md-r2 docs/eval/results/<ngày>-m1-a2-md-r3 docs/eval/results/<ngày>-m1-a2-pdf docs/eval/results/<ngày>-m1-a2-docx docs/eval/results/<ngày>-m1-a2-txt
```

Dọn: `docker compose -f deploy/compose.dev.yml stop ai-api ai-worker` (không xoá volume), dừng backend/frontend, đóng terminal đã nạp biến.

## 15. Khi có đề thật

Chạy lại spike bộ đọc theo `ai/data/README.md`; kết quả thô để trong `ai/data/private/`, chỉ commit số tổng hợp (bản thiết kế mục 15, đoạn "Dữ liệu test"). Khi có bộ câu hỏi chuẩn trên đề thật (bản thiết kế mục 20, câu hỏi mở 2), chạy lại bước 3–14 trên bộ đó.
