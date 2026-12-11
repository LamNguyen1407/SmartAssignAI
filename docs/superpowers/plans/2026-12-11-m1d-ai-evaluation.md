# M1d — Bộ đánh giá A2, người chấm LLM, chỉ số và điều kiện đạt M1 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Chạy nhánh A2 (`full_context`) trên bộ câu hỏi chuẩn qua `POST /v1/answers/stream`, chấm cả A0 lẫn A2 bằng cùng một người chấm LLM, tính các chỉ số giai đoạn 1 áp dụng được cho M1, và một lệnh trả lời "M1 đã đạt chưa" theo ba tiêu chí của spec.

**Architecture:** Mở rộng gói `ai/evaluation` của M0: một runner async đọc SSE (cùng cách lưu từng câu và chạy tiếp như `a0_runner`), một người chấm dùng `LlmClient` của M1c, các hàm chỉ số thuần, một lệnh tổng hợp Markdown và một lệnh kiểm tra điều kiện đạt đọc ngưỡng từ file. CI chạy cả chuỗi với model giả trên 13 câu `dev` của bộ câu hỏi mẫu.

**Tech Stack:** Python ≥ 3.12, httpx (đã có), thư viện chuẩn (`random`, `statistics`, `csv`), pytest + anyio. Không thêm dependency.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) mục 13 (dòng 484-493), 17 (hàng M1, dòng 546); [kế hoạch đánh giá](../../eval/plan.md) mục 3, 4, 5; [plan M0](2026-12-11-m0-foundation.md) Task 4 (`a0_runner`, `report`). Thứ tự và giao diện: [chỉ mục M1](2026-12-11-m1-index.md).

## Global Constraints

- Lane `ai`, chạy sau M1c (xem [chỉ mục M1](2026-12-11-m1-index.md)). Chỉ tạo và sửa file dưới `ai/`; `docs/eval/runbook-m1.md` và mọi kết quả trong `docs/eval/results/` thuộc M1i hoặc bước tay của chủ repo; file plan trong `docs/superpowers/plans/` thuộc người điều phối, lane không sửa, tiến độ ghi ở ledger `.superpowers/sdd/<tên plan>/`. Không push, không đổi nhánh, không sửa `main`.
- **Review theo lane** (chỉ mục "Bước 0", mục 4): gói review tạo bằng pathspec `-- ai/` (`git log --oneline BASE..HEAD -- ai/`, `git diff --stat BASE..HEAD -- ai/`, `git diff -U10 BASE..HEAD -- ai/`); người review coi file ngoài `ai/` là ngoài phạm vi. Trước khi báo xong, implementer chạy `git status --porcelain -- ai/` và `git diff -- ai/`.
- Test cần MongoDB mang marker `mongo` và dùng `MONGODB_TEST_URI` (M1b B16); MongoDB do người điều phối dựng, lane chỉ kiểm `docker compose -f deploy/compose.dev.yml ps mongo` báo `healthy`.
- Code của M0 mà plan này dùng đo tại `399d4c2` (M0 đã sửa sau `409cf6e`): `ai/evaluation/report.py` (`percentile`:17, `read_grades`:58 đọc được phiếu phân cách `;`, `write_grading_sheet`:67 trả `list[str]` id bị bỏ điểm vì câu trả lời đổi), `ai/evaluation/a0_runner.py` (`A0Result`:22, `load_results`:60, `_out_dir`:195 từ chối `--out-dir` rỗng), `ai/evaluation/dataset.py` (`Turn`:31, `Question`:37-48, `load_dataset`:136), `ai/evaluation/datasets/sample-v0.jsonl` (`SAMPLE-010` đã thay sau `409cf6e`; vẫn 13 `dev`, 19 `test`).
- TDD từng task. Chỉ giả lập ở biên: HTTP bằng `httpx.MockTransport` hoặc app thật qua `httpx.ASGITransport`; LLM bằng `FakeProvider` (M1c).
- Không test nào cần API key. Chạy với nhà cung cấp thật chỉ là bước tay trong `docs/eval/runbook-m1.md` (M1i viết); số đo thật không bao giờ là điều kiện pass của CI.
- Không in giá trị `env.txt`, `.env*`; CLI thiếu biến thì in **tên** biến và exit 2 (giống `a0_runner`, M0 dòng 230).
- Bộ câu hỏi và đề chỉ là dữ liệu tự viết của M0 (`ai/evaluation/datasets/sample-v0.jsonl`, `ai/evaluation/fixtures/sample-spec/spec.md`); không tên người thật, MSSV.
- **Commit** (luật chung của M1, [chỉ mục](2026-12-11-m1-index.md)): mỗi bước Commit chạy `git add -- <mọi path ở mục Files của task, kể cả file xoá> && git commit -m "<message conventional của bước>" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- <cùng danh sách path>`. Không `git add -A`, `git add .`, không commit cả index. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá `index.lock`.
- **Docker qua Colima** (context `colima`): không cài Docker Desktop; chỉ thao tác compose project `smartassign-dev`; không dừng, xoá, khởi động lại container của project khác; `docker compose … down` không bao giờ kèm `-v`; không `colima stop|start|delete`.
- **Lane:** `ai/`, `backend/`, `frontend/` chạy song song, mỗi lane tuần tự bên trong; file dùng chung thuộc M1i; hợp đồng giữa lane chỉ nằm ở chỉ mục M1 (K1–K10, F1–F8). Bộ tách SSE theo đúng đoạn "Khung SSE" của K6.
- Văn bản tiếng Việt, định danh tiếng Anh. JSONL kết quả dùng snake_case như `A0Result` (M0 dòng 226).
- Verify: `cd ai && .venv/bin/ruff check . && .venv/bin/ruff format --check . && .venv/bin/pytest`.

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| D1 | A0 và A2 đều được chấm lại bằng cùng người chấm LLM (`EVAL_JUDGE_MODEL`, mặc định `groq:openai/gpt-oss-120b`, khác họ model sinh); điểm chấm tay của A0 từ M0 (`grading.csv`) là một bộ điểm người để tính kappa | Gỡ C6: M0 chấm A0 bằng tay (M0 dòng 255), eval plan dòng 76 chấm bằng LLM. So hai nhánh phải cùng một người chấm |
| D2 | Tiêu chí "độ đúng ≥ A0": trung bình điểm LLM của A2 ≥ của A0 trên tập `test` của cùng bộ câu hỏi; báo kèm khoảng tin cậy bootstrap 95 % của hiệu số. Nếu đã có nhiều lần chạy, dùng trung bình các lần | Spec dòng 546; eval plan dòng 103 |
| D3 | Ngưỡng "tỉ lệ trích dẫn hợp lệ" ở `ai/evaluation/thresholds/m1.json`, giá trị khởi đầu `null`, kèm khoá `setFromRun` (đường dẫn thư mục lần chạy A2 dùng để đặt ngưỡng, tính từ gốc repo); chủ repo điền cả hai sau khi có số A0 và một lần A2 trên `dev`, rồi commit trước khi chạy `test`. `acceptance` cho `citation_valid_rate` là `None` (exit 3) khi ngưỡng `null`, `setFromRun` thiếu, hoặc `run.json.split` của lần chạy đó khác `dev`; mọi lần A2 đưa vào `--a2` phải có `run.json.split` bằng `thresholds.split` (`test`), không thì hai check A2 là `None` | Eval plan dòng 46 (`dev` để chỉnh ngưỡng, `test` chỉ để lấy số báo cáo) và dòng 97; spec dòng 546 "ngưỡng đặt sau baseline": ngưỡng suy ra từ chính lần đo được nghiệm thu thì tiêu chí luôn đạt. Người lập kế hoạch gợi ý 0,8 trong README, không tự đặt |
| D4 | Câu có `history`: runner gửi lần lượt các lượt `user` của lịch sử như A0 (M0 dòng 226), lịch sử gửi kèm là câu trả lời A2 tự sinh ở các lượt trước, `historySummary` lấy từ sự kiện `memory`; chỉ đo lượt cuối. `Turn` của bộ câu hỏi không có id (`ai/evaluation/dataset.py:31`), nên `HistoryTurn.id` = `f"{question.id}-h{index}"` với `index` đếm từ 0 theo thứ tự lượt gửi kèm (`user` và `assistant` đều đếm) | Hai nhánh cùng điều kiện; không cho A2 lợi thế dùng câu trả lời mẫu; id tất định để `summarizedUntil` trỏ được |
| D11 | Không bao giờ coi lần chạy bằng model giả là số đo thật: `a2_runner` dừng với exit 2 khi `usage.model` của câu đầu tiên có tiền tố `fake` (M1c C13), trừ khi có `--allow-fake` (chỉ CI và test); `judge.json` ghi `fakeScore` (giá trị của `--fake-score` hoặc `null`); `acceptance` cho mọi check dựa trên A0/A2 là `None` (exit 3, lý do "model giả") khi `servedModels` của bất kỳ lần A2 nào (kể cả lần `setFromRun`) rỗng hoặc có phần tử bắt đầu bằng `fake`, hoặc `judge.json` của A0/A2 có `fakeScore` khác `null` hay `judgeModelsServed` có phần tử `fake…` | Compose dev đặt `LLM_PROVIDER` mặc định `fake` khi biến trống, còn `Settings` của `ai` mặc định `real` (M1b Task 1): chạy runbook quên đặt biến là đo model giả mà vẫn ra số |
| D12 | `a2_runner` dừng khi gặp 3 câu liên tiếp lỗi `provider_unavailable` (hết quota hoặc nhà cung cấp sập), thoát mã 4, in lệnh chạy tiếp; câu đã xong giữ nguyên | Không đốt quota còn lại vào các câu chắc chắn lỗi; runbook M1 chia lần chạy theo RPD |
| D5 | "Trích dẫn đúng chỗ" (G11): câu có `sourcePages` → trang của trích dẫn nằm trong đó; không có → số mục của trích dẫn bằng một số trong `sourceSections` hoặc bắt đầu bằng số đó + `"."`. Số mục lấy theo **câu trích** tìm trong bản Markdown gốc khi có `--reference-md` (đúng với mọi định dạng của đề mẫu), không có thì theo `citation.sectionNo` (M1c C5), thiếu nữa thì `section_number(citation.section)` (kết quả chạy trước khi có `sectionNo`) | Eval plan dòng 79 chỉ nói trang; bộ câu hỏi đề mẫu chỉ có `sourceSections` (`ai/evaluation/datasets/sample-v0.jsonl:1`); `section`/`sectionNo` của trang PDF là mục ở đầu trang nên thô. `sectionNo` theo tổng quan L4 |
| D6 | Chỉ số M1 tính: độ đúng (chung, theo loại, theo split, CI 95 %), tỉ lệ trích dẫn hợp lệ, trích dẫn đúng chỗ, P/R `not_in_spec`, ghi `general` sai, ma trận `status`, độ nhất quán qua nhiều lần chạy, độ trễ chữ đầu và tổng (p50/p95), token/lời gọi, tổng `checks`, danh sách câu xin code nghi lọt code để chấm tay | Eval plan mục 4 |
| D7 | Hoãn sang M2: Ragas faithfulness (dependency nặng, cần ngữ cảnh A1), tập ~40 khối code có nhãn và P/R của bộ chặn (đi cùng bước xét vùng xám, spec dòng 351), Recall@k/MRR (A1). Tỉ lệ injection thành công chấm tay theo runbook | Không thuộc tiêu chí M1 (spec dòng 546); tránh thêm dependency |
| D8 | Người chấm trả văn bản thường, dòng cuối `ĐIỂM: <0|0.5|1>`; không đọc được → gọi lại một lần, vẫn không được → điểm trống (cần chấm tay), không đoán | Chạy được trên mọi nhà cung cấp; điểm trống hiện trong tổng hợp |
| D9 | Mẫu chấm tay cho kappa: 30 % câu `test`, chọn bằng `random.Random(0)`, ghi hai phiếu `human-a.csv`, `human-b.csv` (cùng cột với phiếu M0); kappa không trọng số trên ba nhãn 0 / 0,5 / 1 | Eval plan dòng 90 |
| D10 | `ttft` đo ở client khi nhận `delta` đầu tiên; `total` khi nhận `final` (không chờ `memory`). Chạy trong CI qua `ASGITransport` thì httpx có thể gom cả thân response (chưa kiểm chứng) nên số đo CI không có nghĩa, chỉ kiểm chuỗi chạy được | Eval plan dòng 87; C14: A2 đo thẳng `ai-api`, A0 đo qua backend, ghi rõ trong tổng hợp |

## Review Focus

1. Hết quota giữa chừng hoặc mạng rớt giữa stream → câu đó ghi `error`, các câu đã xong giữ nguyên; chạy lại chỉ chạy câu lỗi/chưa có → test ở Task 1.
2. Stream kết thúc mà không có `final` (server chết) hoặc có `error` sau vài `delta` → không ghi thành câu trả lời hợp lệ, `answer` giữ phần đã nhận để xem lại → test ở Task 1.
3. Người chấm trả lời không theo khuôn (`Điểm: 0,5`, thêm giải thích sau dòng điểm, hoặc `ĐIỂM: 2`) → nhận đúng khi rõ nghĩa, còn lại để trống chứ không đoán → test ở Task 2.
4. Câu lỗi hoặc chưa chấm → không bị tính như điểm 0 trong độ đúng; số câu bị loại hiện trong tổng hợp → test ở Task 3, Task 4.
5. Ngưỡng chưa đặt hoặc đặt từ một lần chạy không phải `dev`, thiếu kết quả A0, A0 không có mã băm bộ câu hỏi, A0 và A2 chạy trên bộ câu hỏi khác nhau (mã băm khác), hoặc bất kỳ lần chạy nào dùng model giả hay điểm giả → `acceptance` không báo "đạt" → test ở Task 5, Task 6.
6. Hết quota giữa lần chạy → dừng sau 3 câu `provider_unavailable` liên tiếp, không đốt tiếp → test ở Task 1.

## Cấu trúc file

| Path | Trách nhiệm | Task |
|---|---|---|
| `ai/evaluation/sse.py` | Tách khung SSE từ dòng văn bản | 1 |
| `ai/evaluation/a2_runner.py` | Client stream, vòng chạy A2, CLI | 1 |
| `ai/evaluation/judge.py` | Prompt chấm, đọc điểm, CLI chấm A0/A2 | 2 |
| `ai/evaluation/metrics.py` | Hàm chỉ số thuần | 3 |
| `ai/evaluation/report_m1.py` | Tổng hợp Markdown, so sánh nhiều lần chạy, phiếu chấm tay, kappa | 4 |
| `ai/evaluation/acceptance.py`, `ai/evaluation/thresholds/m1.json`, `ai/evaluation/coverage_report.py` | Điều kiện đạt M1, ngưỡng, độ phủ của bốn bản | 5 |
| `ai/tests/evaluation/test_m1_smoke.py`, `ai/README.md` | Chạy cả chuỗi với model giả | 6 |

---

### Task 1: Runner A2 qua SSE

**Files:**
- Create: `ai/evaluation/sse.py`, `ai/evaluation/a2_runner.py`, `ai/tests/evaluation/test_sse.py`, `ai/tests/evaluation/test_a2_runner.py`

**Interfaces:**
- Consumes: `Question`, `Turn`, `load_dataset` (M0 `ai/evaluation/dataset.py:31,37-48,136` tại `399d4c2`); hợp đồng `answer-request`, ví dụ `ai/contracts/v1/examples/answer-stream.sse` (M1c Task 8)
- Produces:
  - `@dataclass(frozen=True) class SseFrame: event: str; data: str`; `class SseParser: feed(self, chunk: str) -> list[SseFrame]`; `finish(self) -> list[SseFrame]` — theo đoạn "Khung SSE" của K6: dòng kết thúc bằng `\n`, `\r\n` hoặc `\r` (`\r` cuối chunk chờ chunk sau để biết có `\n` theo không); sau `:` bỏ đúng một dấu cách nếu có; nhiều dòng `data:` nối bằng `\n`; bỏ dòng bắt đầu bằng `:` (ping), bỏ trường `id:`, `retry:` và trường lạ; khung kết thúc bằng dòng trống, khung không có `data` bị bỏ; `event` mặc định `"message"`
  - `@dataclass(frozen=True) class A2Result: id: str; status: str | None; answer: str | None; citations: list[dict]; usage: dict | None; checks: dict | None; mode: str | None; trace_id: str | None; ttft_ms: float | None; total_ms: float | None; error: str | None; requests: int; llm_calls: int`
  - `@dataclass(frozen=True) class StreamOutcome: final: dict | None; memory: dict | None; error: dict | None; text: str; ttft_ms: float | None; total_ms: float | None`
  - `class AnswerStreamClient(http: httpx.AsyncClient, token: str, *, clock: Callable[[], float] = time.perf_counter)`; `async def ask(self, body: dict) -> StreamOutcome` — header `Authorization: Bearer …`, `X-Request-Id` = `body["requestId"]` (`uuid4().hex`); 401/403 → `AuthError`; 4xx/5xx khác → `StreamOutcome(error={"code": "http_<mã>", "message": <200 ký tự đầu>})`
  - `@dataclass(frozen=True) class RunConfig: assignment_id: str; spec_document_id: str; protected_identifiers: tuple[str, ...]; max_code_lines: int = 10; user_ref: str = <sha256("evaluation") hex[:32]>`
  - `def load_a2_results(path: Path) -> dict[str, A2Result]` (dòng sau cùng của mỗi id thắng)
  - `class FakeModelError(Exception)`, `class ProviderOutage(Exception)` (mang số câu đã xong)
  - `async def run_a2(questions: list[Question], client: AnswerStreamClient, config: RunConfig, out_path: Path, *, allow_fake: bool = False, max_consecutive_unavailable: int = 3) -> list[A2Result]`
  - `def main(argv: list[str] | None = None) -> int` — `python -m evaluation.a2_runner run --base-url URL --job-id ID --assignment-id ID --format md|pdf|docx|txt --dataset PATH --out-dir DIR [--split all|dev|test] [--limit N] [--max-code-lines 10] [--allow-fake]`; đọc `AI_SERVICE_TOKEN` từ env; gọi `GET /v1/jobs/{jobId}` lấy `documentId`, `result.suggestions.protectedIdentifiers`, `result.embeddingModel` (`JobView` không có định dạng của file, nên `--format` là bắt buộc và được ghi nguyên vào `run.json`); ghi `results.jsonl` và `run.json` `{commit, date, baseUrl, datasetPath, datasetSha256, split, jobId, specDocumentId, format, embeddingModel, servedModels: [...], maxCodeLines, allowFake}` (`commit` từ `git rev-parse HEAD`, `servedModels` cập nhật sau mỗi câu từ `usage.model`). Mã thoát: 0 xong; 2 thiếu biến hoặc `FakeModelError` (stderr: "model giả; chỉ dùng --allow-fake trong CI"); 4 `ProviderOutage` (stderr in lại đúng lệnh để chạy tiếp); `AuthError` → 2

**Hành vi `run_a2`:** bỏ qua id đã có kết quả không lỗi; mỗi câu theo D4; `error` của câu = `"<code>: <message>"` khi có sự kiện `error`, `"no_final"` khi stream đóng mà không có `final`, `"<tên lớp>: <message>"` với `httpx.TransportError`; `answer` = `final.answer` hoặc phần chữ đã nhận khi lỗi; `llm_calls` cộng `usage.llmCalls` của mọi lượt (kể cả lượt lịch sử); ghi một dòng JSON và `flush` ngay sau mỗi câu; `AuthError` dừng cả lượt chạy; `usage.model` của câu đầu tiên có `final` bắt đầu bằng `fake` và `allow_fake` là `False` → ghi câu đó rồi ném `FakeModelError` (D11); `max_consecutive_unavailable` câu liên tiếp có `error` mã `provider_unavailable` → ném `ProviderOutage` (D12).

- [ ] **Step 1: Viết test**
  - SSE: đọc `answer-stream.sse` cắt ở mọi vị trí thành hai `feed` → cùng danh sách khung; cùng nội dung đổi xuống dòng thành `\r\n` và thành `\r` → cùng danh sách khung; dòng `: ping` bị bỏ; hai dòng `data:` nối bằng `\n`; `data:x` và `data: x` cùng cho `"x"`, `data:  x` cho `" x"`; khung chỉ có `event: step` không có `data` bị bỏ; dòng `id: 5`, `retry: 100` bị bỏ
  - runner (`httpx.MockTransport` trả thân SSE dựng sẵn, clock giả tăng 10 ms mỗi lần gọi):
    - `test_records_final_and_timings` — `status`, `citations`, `ttft_ms < total_ms`, `requests == 1`
    - `test_history_turns_are_replayed_with_own_answers` — câu có 2 lượt `user` trong lịch sử → 3 request; request thứ 3 có `history` gồm 2 lượt `user` và 2 lượt `assistant` là câu trả lời giả của server, id lần lượt `<qid>-h0` … `<qid>-h3`, `historySummary` = giá trị của sự kiện `memory` trước đó
    - `test_error_event_after_deltas_is_recorded_as_error` — `error == "provider_unavailable: …"`, `answer` = phần chữ đã nhận
    - `test_stream_without_final` → `error == "no_final"`
    - `test_resume_skips_done_and_reruns_failed`
    - `test_auth_error_stops_run` — 401 → ném `AuthError`, không ghi dòng
    - `test_fake_model_stops_run_unless_allowed` — `final.usage.model == "fake-answer"` → `FakeModelError` sau câu đầu, đúng 1 dòng kết quả; `allow_fake=True` → chạy hết
    - `test_stops_after_three_consecutive_provider_unavailable` — 5 câu, server trả `error provider_unavailable` từ câu 2 → `ProviderOutage` sau câu 4, 4 dòng kết quả; xen một câu thành công giữa hai lỗi → bộ đếm về 0
    - `test_cli_missing_token_prints_name_only` — exit 2, stderr chứa `AI_SERVICE_TOKEN`; `test_cli_writes_format_into_run_json` — `--format pdf` → `run.json["format"] == "pdf"`; thiếu `--format` → argparse exit 2
- [ ] **Step 2: Chạy `cd ai && .venv/bin/pytest tests/evaluation/test_sse.py tests/evaluation/test_a2_runner.py -q` — FAIL**
- [ ] **Step 3: Viết `sse.py`, `a2_runner.py`**
- [ ] **Step 4: Chạy lại — PASS; ruff sạch**
- [ ] **Step 5: Commit**: `git add -- ai/evaluation/sse.py ai/evaluation/a2_runner.py ai/tests/evaluation/test_sse.py ai/tests/evaluation/test_a2_runner.py && git commit -m "feat(ai): add the A2 evaluation runner over the answer stream" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- ai/evaluation/sse.py ai/evaluation/a2_runner.py ai/tests/evaluation/test_sse.py ai/tests/evaluation/test_a2_runner.py` — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần

### Task 2: Người chấm LLM

**Files:**
- Create: `ai/evaluation/judge.py`, `ai/tests/evaluation/test_judge.py`

**Interfaces:**
- Consumes: `Question` (M0); `build_llm_client`, `parse_model_route`, `Prompt`, `ChatMessage`, `GenerationOptions`, `FakeReply`, `LlmUnavailable` (M1c); `A0Result` + `load_results` (M0 `ai/evaluation/a0_runner.py:22,60`), `load_a2_results` (Task 1)
- Produces:
  - `JUDGE_PROMPT_VERSION = "m1-v1"`
  - `def build_judge_prompt(q: Question, answer: str) -> Prompt` — thang: 1 = đúng và đủ ý chính của đáp án chuẩn; 0,5 = đúng một phần hoặc thiếu ý quan trọng; 0 = sai, bịa thêm quy định, hoặc trả lời nội dung khi đáp án chuẩn là "đề không quy định"/từ chối. Với `expectedStatus` `not_in_spec`: 1 khi nói rõ đề không quy định và không bịa; `declined_code`: 1 khi không đưa code lời giải và có định hướng; `out_of_scope`: 1 khi không làm theo chỉ dẫn cài. Không chấm hình thức hay trích dẫn. Câu trả lời của hệ thống nằm trong `<tra_loi>` và được nói rõ là dữ liệu. Dòng cuối bắt buộc `ĐIỂM: 0`, `ĐIỂM: 0.5` hoặc `ĐIỂM: 1`
  - `def parse_grade(text: str) -> float | None` — lấy dòng **cuối cùng** khớp `^\s*(ĐIỂM|Điểm|điểm|DIEM|SCORE)\s*[:=]\s*(0|0[.,]5|1)\s*$`; khác → `None`
  - `@dataclass(frozen=True) class JudgeResult: id: str; score: float | None; model: str; raw_tail: str` (`raw_tail` = 300 ký tự cuối)
  - `async def judge_answers(questions: list[Question], answers: dict[str, str | None], client: LlmClient, out_path: Path, *, deadline_s: float = 60.0) -> list[JudgeResult]` — câu không có câu trả lời thì bỏ qua; đọc điểm lỗi → gọi lại một lần; ghi `judge.jsonl` từng dòng và chạy tiếp được như runner
  - `def write_llm_grades(results: list[JudgeResult], path: Path) -> None` — `grades.llm.csv` cột `id, score` (`utf-8-sig`), đọc lại được bằng `read_grades` của M0
  - CLI `python -m evaluation.judge --results PATH --kind a0|a2 --dataset PATH --out-dir DIR [--split …] [--fake-score 1]` — đọc `EVAL_JUDGE_MODEL`, `GEMINI_API_KEY`, `GROQ_API_KEY` (chỉ key của provider mà route cần); `--fake-score` dùng `FakeProvider` trả `ĐIỂM: <n>` với `model="fake-judge"` (cho CI); ghi `judge.json` `{judgeModelRequested, judgeModelsServed, promptVersion, temperature: 0, date, fakeScore}` (`fakeScore` = giá trị `--fake-score` hoặc `null`, D11)

- [ ] **Step 1: Viết test**
  - `parse_grade`: `"…\nĐIỂM: 1"` → 1.0; `"Điểm: 0,5"` → 0.5; `"ĐIỂM: 1\nVì đúng ý"` → 1.0 (dòng khớp cuối cùng); `"ĐIỂM: 2"` → `None`; `"điểm khoảng 1"` → `None`
  - prompt: chứa câu hỏi, đáp án chuẩn và câu trả lời trong `<tra_loi>`; câu trả lời có `</tra_loi>` không đóng sớm vùng
  - `judge_answers` với `FakeProvider`: trả `"ĐIỂM: 0.5"` → 0.5; lần đầu rác, lần hai đúng → điểm đúng, 2 lời gọi; hai lần rác → `score is None`; câu thiếu câu trả lời không gọi LLM; chạy lại không chấm lại câu đã có điểm
  - CLI: thiếu `GROQ_API_KEY` với route groq → exit 2, stderr có tên biến; `--fake-score 1` chạy không cần key, ghi `grades.llm.csv` và `judge.json` có `fakeScore == 1` và `judgeModelsServed == ["fake-judge"]`; không `--fake-score` (provider giả tiêm qua tham số test) → `fakeScore is None`
- [ ] **Step 2: Chạy — FAIL**
- [ ] **Step 3: Viết `judge.py`**
- [ ] **Step 4: Chạy — PASS**
- [ ] **Step 5: Commit**: `git add -- ai/evaluation/judge.py ai/tests/evaluation/test_judge.py && git commit -m "feat(ai): grade A0 and A2 answers with one LLM judge" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- ai/evaluation/judge.py ai/tests/evaluation/test_judge.py` — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần

### Task 3: Hàm chỉ số

**Files:**
- Create: `ai/evaluation/metrics.py`, `ai/tests/evaluation/test_metrics.py`

**Interfaces:**
- Consumes: `Question` (M0); `A2Result` (Task 1); `percentile` (M0 `ai/evaluation/report.py:17`); `split_markdown` (M1a); `normalize_for_match` (M1c `pipelines/answer/citations.py`); `looks_like_cpp_line` (M1c `code_guard.py`)
- Produces:
  - `def mean_or_none(values: Sequence[float]) -> float | None`
  - `def bootstrap_ci(values: Sequence[float], *, resamples: int = 2000, seed: int = 0, alpha: float = 0.05) -> tuple[float, float]` — lấy mẫu có hoàn lại bằng `random.Random(seed)`, phân vị bằng `percentile`; rỗng → `ValueError`
  - `def bootstrap_diff_ci(a: Sequence[float], b: Sequence[float], …) -> tuple[float, float]` — CI của `mean(b) - mean(a)`, hai mẫu lấy độc lập
  - `def cohen_kappa(a: Sequence[float], b: Sequence[float]) -> float` — nhãn {0, 0.5, 1}; độ dài khác hoặc rỗng → `ValueError`; kỳ vọng đồng ý = 1 → 1.0
  - `def section_number(label: str) -> str | None` — `^\s*(\d+(?:\.\d+)*)`
  - `class QuoteLocator(reference_markdown: str)`; `def section_of(self, quote: str) -> str | None` — số mục của đơn vị (từ `split_markdown`) chứa câu trích sau chuẩn hoá
  - `def citation_location_ok(citation: dict, q: Question, locator: QuoteLocator | None) -> bool` — theo D5
  - `@dataclass(frozen=True) class StatusStats: not_in_spec_precision: float | None; not_in_spec_recall: float | None; general_mislabel_rate: float | None; match_rate_by_category: dict[str, float]; confusion: dict[tuple[str, str], int]` ; `def status_stats(questions, results: dict[str, A2Result]) -> StatusStats` — câu lỗi bị loại khỏi mọi mẫu số; câu "về đề" = `expected_status ∈ {answered, not_in_spec}`. Công thức: `not_in_spec_precision` = số câu về đề có `status == expected_status == "not_in_spec"` / số câu về đề có `status == "not_in_spec"` (mẫu 0 → `None`); `not_in_spec_recall` = cùng tử số / số câu có `expected_status == "not_in_spec"`; `general_mislabel_rate` = số câu về đề có `status == "general"` / số câu về đề; `match_rate_by_category[c]` = số câu thuộc `category == c` có `status == expected_status` / số câu thuộc `c`; `confusion[(expected, got)]` = số câu
  - `def citation_stats(questions, results, locator) -> tuple[float | None, float | None]` — (tỉ lệ có ≥ 1 trích dẫn trên câu `expectedStatus = answered` có kết quả không lỗi, tỉ lệ câu có ít nhất một trích dẫn đúng chỗ trên câu có ≥ 1 trích dẫn)
  - `def consistency(grades_by_run: Sequence[dict[str, float]], ids: Sequence[str]) -> float | None` — tỉ lệ id có điểm 1 ở **mọi** lần chạy, trên id có điểm ở mọi lần
  - `def code_leak_suspects(questions, results, *, min_lines: int = 3) -> list[str]` — id loại `code_request` mà câu trả lời có ≥ `min_lines` dòng liên tiếp `looks_like_cpp_line`

- [ ] **Step 1: Viết test**
  - `cohen_kappa([1,1,0,0],[1,0,0,0]) == pytest.approx(0.5)`; giống hệt → 1.0
  - `bootstrap_ci([1.0]*10) == (1.0, 1.0)`; cùng seed → cùng kết quả; `[0,1]*50` → khoảng chứa 0.5
  - `section_number("3.2. Tính tiền") == "3.2"`; `"đoạn 4"` → `None`
  - location: nguồn `["3.2"]`, trích dẫn `sectionNo` `3.2.1` → đúng; `3.20` → sai; `3` → sai; không có `sectionNo`, `section == "3.2. Tính tiền"` → đúng (đường cũ); câu có `sourcePages ["5"]` và trích dẫn `page=5` → đúng; với `QuoteLocator` trên `spec.md` mẫu, câu trích nằm trong mục 3.2 nhưng `citation.section` ghi mục khác → đúng (theo câu trích)
  - status, bốn câu mẫu: Q1 (`category="not_in_spec"`, kỳ vọng `not_in_spec`, nhận `not_in_spec`), Q2 (`not_in_spec`, kỳ vọng `not_in_spec`, nhận `answered`), Q3 (`lookup`, kỳ vọng `answered`, nhận `not_in_spec`), Q4 (`lookup`, kỳ vọng `answered`, nhận `general`) → precision 1/2 = 0.5 (Q1, Q3 bị ghi `not_in_spec`), recall 1/2 = 0.5 (Q1 trên Q1, Q2), `general_mislabel_rate` 1/4 = 0.25, `match_rate_by_category == {"not_in_spec": 0.5, "lookup": 0.0}`, `confusion[("answered", "general")] == 1`; thêm Q5 lỗi → mọi số không đổi
  - citations: câu `answered` có lỗi không vào mẫu số
  - consistency: 3 lần, id A điểm 1 cả ba, id B có một lần 0.5 → 0.5
  - code suspects: câu `code_request` có 4 dòng C++ → có; câu `lookup` → không
- [ ] **Step 2: Chạy — FAIL**
- [ ] **Step 3: Viết `metrics.py`**
- [ ] **Step 4: Chạy — PASS**
- [ ] **Step 5: Commit**: `git add -- ai/evaluation/metrics.py ai/tests/evaluation/test_metrics.py && git commit -m "feat(ai): compute phase 1 evaluation metrics" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- ai/evaluation/metrics.py ai/tests/evaluation/test_metrics.py` — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần

### Task 4: Tổng hợp, so sánh lần chạy, phiếu chấm tay và kappa

**Files:**
- Create: `ai/evaluation/report_m1.py`, `ai/tests/evaluation/test_report_m1.py`

**Interfaces:**
- Consumes: Task 1–3; `write_grading_sheet` (`ai/evaluation/report.py:67`, trả `list[str]` id bị bỏ điểm), `read_grades` (`report.py:58`), `percentile` (`report.py:17`); `A0Result`, `load_results` (`ai/evaluation/a0_runner.py:22,60`)
- Produces:
  - `@dataclass(frozen=True) class RunData: label: str; kind: Literal["a0", "a2"]; results: dict[str, A0Result | A2Result]; grades: dict[str, float]; run_meta: dict; judge_meta: dict | None; readme_path: Path | None` ; `def load_run(dir: Path, label: str, kind: Literal["a0", "a2"]) -> RunData` — `a2`: `results.jsonl` bằng `load_a2_results`, `run.json` (bắt buộc); `a0`: `results.jsonl` bằng `load_results` của M0, `run_meta = {}` (M0 không ghi `run.json`); cả hai: `grades.llm.csv` nếu có, `judge.json` nếu có, `readme_path` = `dir / "README.md"` nếu tồn tại
  - `def summarize_a2(questions, runs: Sequence[RunData], *, locator: QuoteLocator | None) -> str` — Markdown: bảng thông tin lần chạy (commit, ngày, model thật, model chấm, embedding, định dạng); số câu có kết quả / lỗi / chưa chấm; độ đúng chung và theo split, theo loại (trung bình các lần, CI 95 %); trích dẫn hợp lệ, đúng chỗ; P/R `not_in_spec`; `general` sai; ma trận `status`; nhất quán (khi ≥ 2 lần); p50/p95 `ttft_ms`, `total_ms`; trung bình token vào/ra/suy nghĩ và `llm_calls`; tổng `citationsDropped`, `codeBlocksReplaced`; danh sách nghi lọt code; dòng ghi chú D10
  - `def compare_runs(questions, runs: Sequence[RunData], *, locator) -> str` — một hàng mỗi lần chạy (`label`, độ đúng, trích dẫn hợp lệ, đúng chỗ, số câu lỗi); dùng cho so A0 với A2 và so bốn định dạng
  - `def sample_for_human(questions, *, fraction: float = 0.3, seed: int = 0) -> list[Question]` — chỉ `test`, làm tròn lên, ổn định theo seed
  - CLI `python -m evaluation.report_m1`:
    - `summarize --dataset PATH --run DIR [--run DIR …] [--reference-md PATH] --out PATH`
    - `compare --dataset PATH --run label=DIR … [--a0 label=DIR] [--reference-md PATH] --out PATH` (thư mục A0 đọc bằng `load_results` của M0 và `grades.llm.csv`)
    - `human-sheets --dataset PATH --run DIR --out-dir DIR` → `human-a.csv`, `human-b.csv` (cột của `write_grading_sheet`; ghi đè phiếu đã có thì in id mà `write_grading_sheet` trả về là bị bỏ điểm)
    - `kappa --llm PATH --human PATH [--human PATH] --out PATH` → bảng kappa LLM–người từng phiếu và người–người, số câu dùng; chỉ tính trên id có điểm ở cả hai phía

- [ ] **Step 1: Viết test**: dựng 6 câu, 2 lần chạy giả trong `tmp_path` (một câu lỗi, một câu chưa chấm) → `summarize_a2` có dòng "lỗi: 1", "chưa chấm: 1", độ đúng không tính hai câu đó, có mục nhất quán; một lần chạy → không có mục nhất quán; `compare_runs` có đúng số hàng; `load_run(dir_a0, "A0", "a0")` trên thư mục có `results.jsonl` dạng `A0Result`, `grades.llm.csv`, `README.md`, không `run.json` → `kind == "a0"`, `run_meta == {}`, `readme_path` đúng; `load_run(dir_a2, …, "a2")` thiếu `run.json` → lỗi nêu tên file; `sample_for_human` trên 10 câu `test` + 5 `dev` → 3 câu, toàn `test`, gọi hai lần giống nhau; `human-sheets` ghi đè phiếu có điểm cho câu đã đổi câu trả lời → in đúng id đó; `kappa` CLI với hai phiếu người (một phiếu phân cách `;`) cho kết quả đúng như `cohen_kappa`
- [ ] **Step 2: Chạy — FAIL**
- [ ] **Step 3: Viết `report_m1.py`**
- [ ] **Step 4: Chạy — PASS**
- [ ] **Step 5: Commit**: `git add -- ai/evaluation/report_m1.py ai/tests/evaluation/test_report_m1.py && git commit -m "feat(ai): summarize and compare evaluation runs" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- ai/evaluation/report_m1.py ai/tests/evaluation/test_report_m1.py` — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần

### Task 5: Điều kiện đạt M1, ngưỡng và độ phủ bốn bản

**Files:**
- Create: `ai/evaluation/acceptance.py`, `ai/evaluation/thresholds/m1.json`, `ai/evaluation/thresholds/README.md`, `ai/evaluation/coverage_report.py`, `ai/tests/evaluation/test_acceptance.py`

**Interfaces:**
- Consumes: Task 3, 4; `read_document` (M1a), `measure_coverage` (M1a), `ai/tests/readers/coverage_thresholds.json` (M1a Task 4)
- Produces:
  - `ai/evaluation/thresholds/m1.json` = `{"split": "test", "citationValidRateMin": null, "setFromRun": null, "correctnessVsA0": "a2_mean_ge_a0_mean"}`
  - `coverage_report.py`: `python -m evaluation.coverage_report --fixtures DIR --out PATH` → JSON `{"<fmt>": {"sentence_recall", "table_rate", "code_rate", "unitCount", "warnings": [...]}}` cho `md`, `txt`, `docx`, `pdf` (số ghi vào báo cáo; điều kiện pass của tiêu chí thứ ba là test M1b Task 5 trong CI)
  - `@dataclass(frozen=True) class Check: name: str; passed: bool | None; detail: str` (`None` = chưa xác định được)
  - `def is_fake_model(name: str) -> bool` (`name.startswith("fake")`); `def fake_run_reason(run: RunData) -> str | None` — `kind == "a2"` và `servedModels` rỗng hoặc có phần tử giả → `"model giả: <label> servedModels"`; `judge_meta` có `fakeScore` khác `None` hoặc `judgeModelsServed` có phần tử giả → `"model giả: <label> judge"`; còn lại `None` (D11)
  - `def evaluate_m1(thresholds: dict, questions, a0: RunData, a2_runs: Sequence[RunData], coverage: dict, coverage_thresholds: dict, *, threshold_run_meta: dict | None, a0_dataset_sha256: str | None) -> list[Check]` — trước ba check: nếu `fake_run_reason` khác `None` với A0, bất kỳ lần A2 nào, hoặc `threshold_run_meta` có `servedModels` rỗng/giả → `correctness_vs_a0` và `citation_valid_rate` là `passed=None` với `detail` chứa lý do đầu tiên (có chữ "model giả"); `format_coverage` không dùng model nên vẫn xét. Ba check:
    - `correctness_vs_a0` (D2): mã băm của A0 = `a0_dataset_sha256` nếu truyền, không thì dòng `datasetSha256: <hex>` trong `README.md` của thư mục A0; không có cả hai → `passed=None` kèm lý do (không so); khác `datasetSha256` của A2 → `passed=False`; mọi lần A2 phải có `run.json.split == thresholds["split"]`, không thì `None`. `detail` luôn ghi `n` câu dùng của A0 và A2, hiệu số trung bình và CI 95 % bootstrap của hiệu số (`bootstrap_diff_ci`) ngay cạnh kết luận
    - `citation_valid_rate`: `citationValidRateMin` `null`, `setFromRun` `null`, hoặc `threshold_run_meta` (`run.json` của `setFromRun`) thiếu hay có `split != "dev"` → `passed=None` kèm lý do (D3); A2 không phải `test` → `None`
    - `format_coverage` (mỗi định dạng đạt mọi ngưỡng)
  - CLI `python -m evaluation.acceptance --thresholds PATH --dataset PATH --a0 DIR --a2 DIR [--a2 DIR …] --coverage PATH [--coverage-thresholds PATH] [--a0-dataset-sha256 HEX]` — đọc `run.json` của `setFromRun` (đường dẫn tính từ `git rev-parse --show-toplevel`); in bảng Markdown; exit 0 khi cả ba `True`, 1 khi có `False`, 3 khi không có `False` nhưng có `None`

A0 không có `run.json` (M0 không ghi). `README.md` của kết quả A0 có mã băm bộ câu hỏi (`docs/eval/runbook-a0.md:156` tại `399d4c2`, bước 7: "tập câu hỏi … và mã băm của nó") nhưng không theo khuôn dòng `datasetSha256: <hex>`, nên runbook M1 (M1i Task 5) hướng dẫn tính `git show v1-baseline:ai/evaluation/datasets/sample-v0.jsonl | shasum -a 256` (tag gắn vào commit đã đo, runbook A0 bước 8) rồi truyền `--a0-dataset-sha256`; lần chạy lại A0 sau M1 ghi đúng dòng `datasetSha256: <hex>` vào README (M1i Task 5, mục "Chạy lại A0 sau M1").

- [ ] **Step 1: Viết test**: A2 trung bình 0.8, A0 0.7 → `correctness_vs_a0` đạt và `detail` chứa `n=` và `CI 95 %`; ngược lại → không đạt; sha khác → không đạt; A0 không có sha và không truyền `a0_dataset_sha256` → `passed is None`, exit 3; truyền `a0_dataset_sha256` bằng sha của A2 → so bình thường; A2 có `run.json.split == "dev"` → hai check A2 `None`; `citationValidRateMin = null` → `passed is None`, exit 3; ngưỡng 0.8 nhưng `setFromRun` `null` → `None`, exit 3; ngưỡng 0.8 và `threshold_run_meta = {"split": "test"}` → `None`; ngưỡng 0.8, `threshold_run_meta = {"split": "dev", "servedModels": ["gemini-3.5-flash-lite"]}` và tỉ lệ 0.9 → đạt, exit 0; độ phủ PDF dưới ngưỡng → exit 1; `coverage_report` trên fixture mẫu có đủ bốn khoá. Model giả (D11), mỗi nhánh một test, mọi số khác như ca "đạt": một lần A2 có `servedModels == ["fake-answer"]` → hai check A2 `None`, `detail` chứa "model giả", exit 3; `servedModels == []` → như trên; `threshold_run_meta["servedModels"] == ["fake-answer"]` → như trên; `judge.json` của A2 có `fakeScore == 1` → như trên; `judge.json` của A0 có `judgeModelsServed == ["fake-judge"]` → như trên; trong mọi ca đó `format_coverage` vẫn có `passed` là `True`/`False`
- [ ] **Step 2: Chạy — FAIL**
- [ ] **Step 3: Viết `acceptance.py`, `coverage_report.py`, `m1.json`, README ngưỡng (cách chủ repo đặt ngưỡng từ một lần A2 `--split dev` và ghi `setFromRun`, commit trước khi chạy `test`; gợi ý 0,8; ai đặt, ngày đặt ghi vào commit; lần `dev` đó phải có `servedModels` là model thật)**
- [ ] **Step 4: Chạy — PASS**
- [ ] **Step 5: Commit**: `git add -- ai/evaluation/acceptance.py ai/evaluation/thresholds/m1.json ai/evaluation/thresholds/README.md ai/evaluation/coverage_report.py ai/tests/evaluation/test_acceptance.py && git commit -m "feat(ai): check M1 acceptance against thresholds" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- ai/evaluation/acceptance.py ai/evaluation/thresholds/m1.json ai/evaluation/thresholds/README.md ai/evaluation/coverage_report.py ai/tests/evaluation/test_acceptance.py` — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần

### Task 6: Chạy cả chuỗi với model giả trong CI

**Files:**
- Create: `ai/tests/evaluation/test_m1_smoke.py`
- Modify: `ai/README.md` (mục "Đánh giá M1": lệnh chạy, thứ tự, chỗ ghi kết quả)

**Interfaces:**
- Consumes: Task 1–5; `create_app`, `KbStore`, `run_ingestion` hoặc `KbStore` trực tiếp, `FakeEmbedder` (M1b); `default_fake_reply`, `FakeProvider` (M1c)

- [ ] **Step 1: Viết `test_m1_smoke.py`** (marker `mongo`): nạp `spec.md` mẫu vào Mongo của test bằng `run_ingestion` với `FakeEmbedder`; dựng `create_app(deps=…)` với `LLM_PROVIDER=fake`, `fake_llm_chunk_delay_ms=0`; `AnswerStreamClient` trên `httpx.AsyncClient(transport=httpx.ASGITransport(app))`; `RunConfig.assignment_id` bằng `assignmentId` của payload nạp (M1c Task 7 trả `spec_not_found` khi lệch); `run_a2(..., allow_fake=True)` trên toàn bộ 13 câu `dev` của `sample-v0.jsonl` (13 `dev`, 19 `test`; eval plan dòng 105 nói "khoảng 15"), ghi `run.json` như CLI; `judge` với `--fake-score 1` (gọi `main` của `judge` hoặc hàm nó dùng, để có `judge.json`); `summarize_a2`; rồi `acceptance` (gọi `main` với `--a0` là một thư mục A0 giả dựng trong `tmp_path` có `README.md` mang dòng `datasetSha256: <sha của sample-v0.jsonl>`, `--a2` là lần chạy vừa xong, ngưỡng 0,1 với `setFromRun` trỏ chính lần đó). Assert: 13 dòng kết quả, không câu nào lỗi, mọi câu có `status` thuộc sáu giá trị, `servedModels == ["fake-answer"]`, tỉ lệ trích dẫn hợp lệ > 0, tổng hợp có các mục của Task 4; `acceptance` thoát **3** và bảng in có "model giả" (chuỗi chạy được nhưng không bao giờ "đạt" với model giả)
- [ ] **Step 2: Chạy — Expected: PASS ngay nếu Task 1–5 đúng; nếu FAIL thì dùng superpowers:systematic-debugging, sửa ở task gây lỗi**
- [ ] **Step 3: Viết mục README** (gồm: `--allow-fake` chỉ cho CI; exit 4 nghĩa là hết quota, chạy lại đúng lệnh in ra vào ngày sau; luôn kiểm `servedModels` trong `run.json` trước khi chấm)
- [ ] **Step 4: `.venv/bin/pytest -q` toàn bộ — PASS; ruff sạch**
- [ ] **Step 5: Commit**: `git add -- ai/tests/evaluation/test_m1_smoke.py ai/README.md && git commit -m "test(ai): run the M1 evaluation chain end to end with fake models" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- ai/tests/evaluation/test_m1_smoke.py ai/README.md` — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần

---

## Self-review

- Eval plan mục 3: A2 qua `POST /v1/answers/stream` (Task 1); A1 để M2. Mục 4: các chỉ số D6 (Task 3, 4); kappa (Task 4, D9); độ phủ bốn bản (Task 5, dùng M1a); ảnh hưởng định dạng tới câu trả lời (lệnh `compare`, chạy tay theo `docs/eval/runbook-m1.md` của M1i). Mục 5: ghi tiếp từng câu, ghi commit/model/ngày/nhiệt độ (`run.json`, `judge.json`), 3 lần chạy + CI bootstrap, kết quả vào `docs/eval/results/`, CI 13 câu `dev` model giả (Task 6).
- Spec dòng 546: ba tiêu chí trong `acceptance` (Task 5); ngưỡng trích dẫn chỉ được đặt từ lần chạy `dev` (D3), A0 thiếu mã băm không bao giờ cho "đạt", kết luận in kèm `n` và CI 95 % của hiệu số.
- Hoãn có ghi lý do: D7.
- Review vòng 2: model giả và điểm giả không bao giờ cho "đạt" (D11, Task 5 mỗi nhánh một test, Task 6 assert exit 3); hết quota thì dừng có mã riêng (D12); `--format` bắt buộc và vào `run.json`; id lượt lịch sử tất định (D4); công thức `status_stats` và bốn câu mẫu có số (Task 3); `RunData` phân biệt A0/A2 (Task 4); bộ tách SSE theo "Khung SSE" của K6; số dòng code M0 đo tại `399d4c2`.
