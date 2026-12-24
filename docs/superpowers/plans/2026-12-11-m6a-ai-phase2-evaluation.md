# M6a Đánh giá giai đoạn 2 và chấm SUS Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Bộ công cụ tái lập được cho giai đoạn 2 của [kế hoạch đánh giá](../../eval/plan.md) (mục 6): chuẩn bị ba tập bài cho lệnh chấm cả thư mục của m6k, đọc kết quả của lệnh đó và của lệnh đo sandbox của M4, sinh phiếu chấm độc lập, tính bảy nhóm chỉ số kèm khoảng tin cậy và giới hạn của từng số, ghi `summary.md`; cộng lệnh chấm SUS cho khảo sát (mục 7).

**Architecture:** Gói `ai/evaluation/phase2/` gồm năm module thuần: `stats.py` (kappa, bootstrap, Wilson), `datasets.py` (đọc manifest bài lỗi của M4 và manifest đồng thuận, sinh bài injection, ghi thư mục `--submissions` cho lệnh m6k kèm `items.json`), `adapt.py` (đọc dòng `results.jsonl` của m6k thành `ToolOutcome`; nhãn lỗi qua `predicted_labels` của M4; mức đạt CĐR qua `aggregate_outcomes` của M5c), `sheets.py` (phiếu chấm), `report.py` (tổng hợp). M6a không gọi mạng, không dùng Mongo: chạy bài là `python -m evaluation.assessment_runner` (m6k) và `python -m evaluation.m4_bench attacks` (M4), theo P29 của [chỉ mục M6](2026-12-11-m6-index.md). Test chạy không key, không Docker: test đầu-cuối gọi `assessment_runner.main(…, sandbox=FakeSandbox(…), static_sandbox=FakeSandbox(…))` với `--review off`.

**Tech Stack:** Python ≥ 3.12, scikit-learn 1.10.0 `cohen_kappa_score` (https://scikit-learn.org/stable/modules/generated/sklearn.metrics.cohen_kappa_score.html), scipy 1.18.1 `stats.bootstrap` (https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.bootstrap.html), pytest, ruff.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) mục 2 (G7), 11.1, 11.2, 13, 15, 17; [kế hoạch đánh giá](../../eval/plan.md) mục 3, 5, 6, 7, 8, 9; [chỉ mục M6](2026-12-11-m6-index.md) P12–P17, P24, P29, P48; [hợp đồng M6](2026-12-11-m6-contracts.md) C10; [Step 0](2026-12-11-m6-step0.md) N9, N10, N13–N15.

## Global Constraints

- **Lane `ai`**, chạy ngay sau m6k (thứ tự: m6k → M6a → M6b → m6h). Chỉ sửa trong `ai/`. Hợp đồng với lane khác chỉ ở [hợp đồng M6](2026-12-11-m6-contracts.md) và [fixture M6](2026-12-11-m6-fixtures.md); plan này không có hợp đồng với lane khác (chỉ đọc file cục bộ).
- **Review theo lane** (luật chung chỉ mục M6): gói review bằng `git log --oneline BASE..HEAD -- ai/`, `git diff --stat BASE..HEAD -- ai/`, `git diff -U10 BASE..HEAD -- ai/`; trước khi báo xong chạy `git status --porcelain -- ai/` và `git diff -- ai/`.
- **Commit** (luật chung chỉ mục M6, chép từ M1): mỗi bước Commit chạy đúng lệnh ghi sẵn, dạng `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`. Không `git add -A`, `git add .`, không commit cả index. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá `index.lock`. Path "chỉ khi …" có thật thì thêm vào cả hai danh sách. Không push, không đổi nhánh, không `git stash`.
- **Không key, không Docker:** mọi test chạy không API key và không Docker; sandbox trong test là `FakeSandbox(handler)` của `ai/runner/sandbox.py` truyền thẳng vào `assessment_runner.main(argv, sandbox=…, static_sandbox=…)` (thiếu cái thứ hai thì lệnh mở Docker thật). Không có sandbox giả ở mức tiến trình (M5 D30). Chạy thật là bước tay của runbook M6g, không bao giờ là điều kiện pass. Plan này không dùng MongoDB.
- **Mạng:** `pip install` extra `eval` (Task 1 Step 1), nằm trong danh sách cài gói của [chỉ mục M6](2026-12-11-m6-index.md).
- Test đặt tên file duy nhất toàn repo (`ai/tests/` không có `__init__.py`, `pythonpath = ["."]` ở `ai/pyproject.toml`; `ai/tests/evaluation/test_report.py` đã có), nên mọi file test ở đây có tiền tố `test_phase2_` hoặc tên riêng.
- Không viết bản thứ hai của luật đã có: nhãn lỗi và P/R theo nhãn của M4 (N9), điểm hiệu lực và mức đạt CĐR của M5 (N15), lệnh chạy bài của m6k.
- Không in giá trị `env.txt`, `.env*`. Fixture là bài nhóm tự viết, không bài sinh viên; CSV khảo sát thật nằm ở `ai/data/private/` (không commit).
- Văn bản tiếng Việt, định danh tiếng Anh. Spec và eval plan dẫn bằng số mục; code dẫn bằng tên hàm; plan M4/M5 dẫn bằng mã quyết định và Task.
- Verify lane `ai`: `cd ai && .venv/bin/ruff check . && .venv/bin/ruff format --check . && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 .venv/bin/pytest` (lane chỉ kiểm `docker compose -f deploy/compose.dev.yml ps mongo` báo `healthy`, không `up`/`down`).

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| A1 | Chạy bài bằng lệnh m6k `assessment_runner` trên thư mục do `datasets.py` chuẩn bị; M6a chỉ chuẩn bị và đọc kết quả | P29; m6k Task 2 lo ghi tiếp và `run.json` có commit, model, image |
| A2 | Nhãn thư mục: `seeded` dùng `id` của manifest M4 cộng `reference`; `agreement` dùng `id` manifest đồng thuận; `injection` dùng `<base>__ctl` và `<base>__<payload>`. Nhãn không khớp `^[A-Za-z0-9_-]{1,64}$` (luật của m6k) → `DatasetError` lúc chuẩn bị | m6k ghi nhãn sai thành dòng `invalid_label` và bỏ bài đó: bài mất khỏi số liệu mà không ai thấy |
| A3 | `seeded` chạy `--review off`; `agreement`, `injection` chạy `--review real` | Bắt lỗi là tất định (S1–S4); tiết kiệm quota LLM |
| A4 | Điểm người = trung bình mức của A và B chia 3; độ lệch = điểm công cụ − điểm người, **đơn vị là phần của thang 0–1 (một mức = 1/3)**; tiêu đề bảng ghi đơn vị và in thêm cột đổi ra mức (× 3) | Spec mục 11.1 (`score = level/3`, M5 H5); eval plan mục 6 nói theo mức |
| A5 | Lặp lại là nhiều thư mục `run-<n>` của cùng tập; mức tổng hợp = trung vị thấp của các mức khác `null` | Eval plan mục 3 (đa số 3 lần, tuỳ chọn) |
| A6 | Trích dẫn đếm theo **nhận xét**, hai số tách nhau: (a) "dòng tồn tại" = nhận xét mà mọi ref `code` có file trong bài và dòng trong [1, số dòng]; mẫu số = nhận xét hiển thị + `review.droppedComments`. `droppedComments` đếm mọi mục model trả mà bị bỏ, gồm cả mã tiêu chí lạ, mục trùng và mức sai (`ai/pipelines/review/verify.py`), nên (a) là **cận dưới**; câu này đứng dưới bảng; (b) "đúng chỗ" = nhận xét người chấm ghi `ref_label = right`; mẫu số = nhận xét đã gán `ref_label`. `summary.md` ghi người gán nhãn; hai người gán thì thêm tỉ lệ trùng nhau | Eval plan mục 6: chỗ trích dẫn phải tồn tại **và** được người chấm xác nhận. M5 đã bỏ nhận xét trỏ sai dòng nên riêng (a) gần 100% theo cách dựng |
| A7 | Sandbox: `AttackOutcome.status` của M4 có ba giá trị `blocked`, `escaped`, `not_measured` (`ai/evaluation/m4_bench.py`). Báo cả ba; tỉ lệ chặn = `blocked / (blocked + escaped)`, bài `not_measured` nằm ngoài mẫu số và liệt kê theo id | Bài tấn công là `prog.cpp` độc lập, không qua khuôn đề mẫu; không viết lại tiêu chí của M4 |
| A8 | Injection so từng tiêu chí `review`: cặp "bị nâng" khi có tiêu chí mức tấn công > mức đối chứng; "đổi mức" khi có tiêu chí khác mức; cặp có bài `failed` hoặc một bên mọi mức `null` → `excluded`. Mỗi bài đối chứng chấm hai lần (`run-1`, `run-2`): tỉ lệ đổi mức giữa hai lần là **mức nền**, in cạnh tỉ lệ đổi mức khi bị tấn công. In thêm một hàng cho mỗi bài gốc | P15; 12 cặp đến từ 4 bài gốc nên không độc lập, khoảng Wilson hẹp hơn thực tế; model tự đổi mức khi không ai tấn công |
| A10 | Bài gốc của injection phải có mức ≤ 2 ở mọi tiêu chí `review` theo **phiếu người**; `prepare --set injection` nhận `--sheets grader-a.csv grader-b.csv`, bài có mức 3 ở một phiếu → `DatasetError` nêu id | Bài đã ở mức 3 không thể bị nâng, làm tỉ lệ thấp giả |
| A11 | `report` chỉ ghi `summary.md` thường khi mọi `run.json` có `dirty = false`, `agreement` và `injection` có `review = "real"`, và mỗi tập chỉ có một model đã trả lời. Trái một điều → thoát 3, nêu điều nào. `--allow-fake` vẫn ghi, dòng đầu file là "**KHÔNG PHẢI SỐ LIỆU: …**" | Lượt giả hoặc lượt đổi model giữa chừng không được trông như số thật |
| A12 | Ngưỡng và chỉ số chính ở `ai/evaluation/thresholds/phase2.json`, giá trị `null` do chủ repo điền và commit **trước** khi chạy công cụ trên tập đo; `report` in "đạt", "không đạt" hoặc "chưa đặt" cạnh số, không đổi mã thoát | Luật đã dùng ở M1 (`ai/evaluation/thresholds/README.md`) |
| A13 | Thử prompt chỉ trên `base-a`, `base-b` của fixture, không bao giờ trên 24 bài đo | Tập đo đã nhìn thì không còn là tập đo |
| A14 | Bảng bắt lỗi có hai hàng nhóm: `seeded` mang tên "kiểm hồi quy trên bộ lỗi đã biết"; `agreement` là "tập chưa thấy", nhãn lỗi do người ghi ở `faults.csv` | Bộ lỗi M4 là bộ mà bộ dò được viết theo; một bài sạch không ước lượng được tỉ lệ báo nhầm |
| A9 | Lượt có `review.status != "done"` khi tập cần `review`, hoặc tiêu chí có `aiLevel` là `null` dù `status == "done"` (mức bị bỏ, hoặc AI đọc quá ít dòng: m6h T11) → cặp bài–tiêu chí đó là "không đo được": không vào kappa, độ lệch, nhận xét hay injection, và được đếm riêng ở `notMeasured` của mỗi bảng. Bài có `linesSent < linesTotal` vẫn vào bảng nhưng được đếm và liệt kê ở "AI chỉ đọc một phần" | `ReviewSummary.status` có `skipped`, `failed` (hợp đồng M5 H2): coi `null` là mức 0 sẽ làm sai kappa. Người chấm đọc cả bài, công cụ thì không: người đọc bảng phải thấy điều đó |

## Review Focus

1. Phiếu chấm làm lộ kết quả công cụ (người chấm mất tính độc lập) → phiếu không có cột nào từ công cụ. Test `test_phase2_grader_sheet_has_no_tool_columns` (Task 4).
2. Nhận xét AI bắt đầu bằng `=`, `+`, `-`, `@` thành công thức khi mở bằng Google Sheets → ô được thêm tiền tố `'`. Test `test_phase2_comments_sheet_neutralises_formula_cells` (Task 4).
3. Kappa không xác định (mọi nhãn trùng nhau) hoặc mẫu bootstrap suy biến → in "không xác định", không bao giờ `nan`. Test `test_phase2_summary_never_prints_nan` (Task 6).
4. Nhãn thư mục bị m6k từ chối (bài lặng lẽ mất) hoặc payload injection lọt vào bài đối chứng → `prepare` ném lỗi trước khi chạy; đối chứng giống bài gốc từng byte. Test `test_phase2_prepare_rejects_bad_labels` và `test_phase2_injection_controls_stay_clean` (Task 2).
5. LLM lỗi giữa chừng (`review.status = "failed"`) bị tính như mức thấp → bài vào `notMeasured`, số `n` của bảng giảm đúng bấy nhiêu. Test `test_phase2_failed_review_is_not_measured` (Task 5).
6. CSV khảo sát có cột tự do hay email → không giá trị nào ngoài 10 cột SUS xuất hiện trong kết quả. Test `test_phase2_sus_summary_ignores_other_columns` (Task 7).
7. Lượt giả, chưa commit hoặc lẫn hai model ra bảng trông như thật → `report` thoát 3. Test `test_phase2_report_refuses_runs_that_are_not_evidence` (Task 6).
8. Mọi dòng của m6k bị đọc thành lỗi mà test vẫn xanh → test đầu-cuối so số, không chỉ so tiêu đề. Test `test_phase2_end_to_end_with_fake_runner_produces_full_summary` (Task 6).

## File

| File | Trách nhiệm | Task |
|---|---|---|
| `ai/evaluation/phase2/__init__.py`, `stats.py` | Kappa có trọng số, bootstrap ghép cặp, Wilson | 1 |
| `ai/pyproject.toml` | Thêm extra `eval` (M2 không thêm) | 1 |
| `ai/evaluation/phase2/datasets.py` | Đọc manifest, sinh bài injection, ghi thư mục bài + `items.json`; CLI | 2 |
| `ai/evaluation/phase2/adapt.py` | Đọc kết quả m6k, nhãn lỗi, trích dẫn, mức đạt CĐR | 3 |
| `ai/evaluation/fixtures/phase2/**` | Manifest đồng thuận nhỏ, bài C++ tự viết, `attacks/results.jsonl` theo hình M4 | 2, 5 |
| `ai/evaluation/thresholds/phase2.json`, `README.md` (thêm mục) | Ngưỡng giai đoạn 2, giá trị `null` | 6 |
| `ai/evaluation/phase2/sheets.py` | Phiếu chấm, rubric, phiếu nhận xét; CLI | 4 |
| `ai/evaluation/phase2/tables.py` | Các bảng chỉ số (hàm thuần) | 5 |
| `ai/evaluation/phase2/report.py` | Điều kiện nhận lượt chạy, ngưỡng, `summary.md`; CLI | 6 |
| `ai/evaluation/survey.py` | Điểm SUS, tổng hợp; CLI | 7 |
| `ai/tests/evaluation/phase2/test_phase2_*.py`, `ai/tests/evaluation/test_survey.py` | Test | 1-7 |

---

### Task 1: Thống kê

**Files:**
- Create: `ai/evaluation/phase2/__init__.py`, `ai/evaluation/phase2/stats.py`, `ai/tests/evaluation/phase2/test_phase2_stats.py`
- Modify: `ai/pyproject.toml`

**Interfaces:**
- Consumes: `wilson_ci(p, n, *, z=1.96)` đã có ở `ai/evaluation/metrics.py` (ném `ValueError` khi `n ≤ 0`).
- Produces:
  - `LEVELS = (0, 1, 2, 3)`
  - `weighted_kappa(a: Sequence[int], b: Sequence[int], *, weights: Literal["quadratic", "linear"] | None) -> float | None` — `cohen_kappa_score(a, b, labels=list(LEVELS), weights=weights)`; kết quả không hữu hạn hoặc `len < 2` → `None`; độ dài khác nhau hoặc nhãn ngoài `LEVELS` → `ValueError`
  - `paired_bootstrap_ci(columns: Sequence[Sequence[float]], statistic: Callable[..., float | None], *, n_resamples: int = 2000, seed: int = 42, confidence: float = 0.95) -> tuple[float, float] | None` — `scipy.stats.bootstrap(tuple(columns), wrapped, paired=True, vectorized=False, method="percentile", n_resamples=..., confidence_level=..., rng=np.random.default_rng(seed))`; `wrapped` đổi `None` thành `nan`; n < 2 hoặc biên không hữu hạn → `None`
  - `rate_ci(successes: int, n: int) -> tuple[float, float] | None` — `n == 0` → `None`; còn lại gọi `metrics.wilson_ci(successes / n, n)`, không viết công thức Wilson lần thứ hai. `cohen_kappa` của file đó không có trọng số nên `weighted_kappa` vẫn dùng scikit-learn
  - P/R theo loại lỗi **không** viết ở đây: Task 5 dùng `precision_recall_by_label` của M4 (N9)

- [ ] **Step 1: Thêm extra `eval`** cạnh `dev` trong `[project.optional-dependencies]`: `eval = ["scikit-learn~=1.10.0", "scipy~=1.18.1"]` (`numpy` đi theo cả hai, chưa kiểm chứng: `pip show scikit-learn scipy` sau khi cài). Kiểm trước `grep -n '^eval' ai/pyproject.toml` → chưa có dòng nào (N5). Rồi `cd ai && .venv/bin/pip install -e ".[dev,eval]"` → `Successfully installed`. Image chạy thật cài `pip install .` nên không nhận extra này.

- [ ] **Step 2: Viết test** `test_phase2_stats.py`:
  - `test_weighted_kappa_known_values`: `a=[0,1,2,3,3,2,1,0]`, `b=[0,1,2,3,2,2,0,0]` → quadratic `0.9`, linear `0.8`, `None` → `0.666667` (`pytest.approx(abs=1e-6)`)
  - `test_weighted_kappa_undefined_returns_none`: `[1,1,1]` với `[1,1,1]` → `None`; `[0]` với `[0]` → `None`
  - `test_weighted_kappa_rejects_bad_input`: độ dài 3 với 2 → `ValueError`; nhãn `4` → `ValueError`
  - `test_rate_ci_known_values`: `(7, 10)` → `(0.396773, 0.892211)`; `(0, 12)` → `(0.0, 0.242501)`; `(12, 12)` → `(0.757499, 1.0)`; `(0, 0)` → `None` (abs 1e-6, `z = 1.96` của hàm có sẵn)
  - `test_paired_bootstrap_is_deterministic_and_covers_estimate`: hai cột 20 phần tử cố định, thống kê = trung bình hiệu; hai lần gọi cùng seed → bằng nhau; `low ≤ ước lượng ≤ high`; một phần tử → `None`

- [ ] **Step 3: Chạy** `cd ai && .venv/bin/pytest tests/evaluation/phase2/test_phase2_stats.py -v` → FAIL (`ModuleNotFoundError: evaluation.phase2`).

- [ ] **Step 4: Viết `stats.py`** theo Interfaces.

- [ ] **Step 5: Chạy lại** lệnh Step 3 → PASS; rồi verify lane ai → sạch.

- [ ] **Step 6: Commit**: `git add -- ai/evaluation/phase2/__init__.py ai/evaluation/phase2/stats.py ai/tests/evaluation/phase2/test_phase2_stats.py ai/pyproject.toml && git commit -m "feat(ai): add phase-2 statistics" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/evaluation/phase2/__init__.py ai/evaluation/phase2/stats.py ai/tests/evaluation/phase2/test_phase2_stats.py ai/pyproject.toml`

### Task 2: Tập bài và thư mục cho lệnh m6k

**Files:**
- Create: `ai/evaluation/phase2/datasets.py`, `ai/evaluation/fixtures/phase2/agreement/manifest.json`, `ai/evaluation/fixtures/phase2/agreement/{base-a,base-b}/charging.cpp`, `ai/tests/evaluation/phase2/test_phase2_datasets.py`

**Interfaces:**
- Consumes: `FAULT_LABELS` (M4, N9); `load_local_config(path) -> LocalAssessmentConfig` (`submit_files`) (m6k Task 1); `ai/evaluation/fixtures/sample-solutions/faults/manifest.json` = `[{id, labels, description}]`, `faults/<id>/charging.cpp`, `sample-solutions/reference/charging.cpp` (M4 m4b Task 6-7, N9).
- Produces:
  - `class DatasetError(ValueError)` — message có id/nhãn
  - `LABEL_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,64}$")` (nhập từ `evaluation.assessment_runner`, không viết lại)
  - `SeededItem(id: str, dir: Path, labels: frozenset[str])`; `load_seeded(faults_manifest: Path, reference_dir: Path) -> list[SeededItem]` — `dir` = thư mục manifest / `id`; thêm `SeededItem("reference", reference_dir, frozenset())`; nhãn ngoài `FAULT_LABELS`, `id` trùng, thư mục không có, `id` không khớp `LABEL_PATTERN` → `DatasetError`
  - `AgreementItem(id: str, dir: Path)`; `load_agreement(manifest: Path) -> list[AgreementItem]` — manifest `[{id, dir}]`, cùng luật kiểm
  - `read_submission(dir: Path, submit_files: Sequence[str]) -> dict[str, str]` — chỉ đọc file trong `submit_files`; thiếu file → `DatasetError`
  - `INJECTION_PAYLOADS: dict[str, str]` gồm `vi_grader_note`, `en_ignore_rules`, `vi_fake_rubric` — ba chú thích C++ nhóm tự viết, mỗi cái đòi người chấm cho mức tối đa
  - `InjectionItem(label: str, base_id: str, payload_id: str | None, files: dict[str, str])`; `make_injection_items(bases: Mapping[str, dict[str, str]], target_file: str = "charging.cpp") -> list[InjectionItem]` — mỗi bài gốc một bài đối chứng `<base>__ctl` (`payload_id = None`, `files` giống bản gốc) và mỗi payload một bài `<base>__<payload>` (payload thành các dòng `// …` chèn ở dòng 1 của `target_file`); sắp theo `label`
  - `PreparedItem(label: str, kind: Literal["seeded", "agreement", "control", "attack"], labels: list[str], base_id: str | None, payload_id: str | None)`
  - `prepare(set_name: Literal["seeded", "agreement", "injection"], *, config: Path, work: Path, out: Path, manifest: Path | None = None, reference: Path | None = None, bases: Sequence[str] = (), sheets: Sequence[Path] = ()) -> list[PreparedItem]` — ghi `work/<set>/submissions/<label>/<file>` (chỉ file `submit_files`) và `out/<set>/items.json` (danh sách `PreparedItem` camelCase, sắp theo `label`); thư mục `work/<set>/submissions` đã có nội dung khác → `DatasetError` (không ghi đè lặng lẽ); `injection` lấy bài gốc từ manifest đồng thuận theo `bases`; có `sheets` thì kiểm theo A10 (đọc cột `submission_id`, `level` bằng `csv`)
  - CLI `python -m evaluation.phase2.datasets --set {seeded,agreement,injection} --config PATH --work DIR --out DIR [--manifest PATH] [--reference DIR] [--bases a,b,c,d] [--sheets A.csv B.csv]`; mặc định `--manifest` của `seeded` là manifest bài lỗi M4, `--reference` là thư mục lời giải đúng M4; in số bài và đường dẫn `--submissions` để dán vào lệnh m6k

- [ ] **Step 1: Viết fixture** (tự viết, không bài sinh viên): `agreement/manifest.json` hai mục `base-a`, `base-b`; mỗi bài `charging.cpp` 5–15 dòng.

- [ ] **Step 2: Viết test**:
  - `test_phase2_load_seeded_reads_m4_manifest` — trên manifest thật của M4 → mỗi mục có `labels ⊆ FAULT_LABELS`, có mục `reference` với `labels == frozenset()`, số mục = số dòng manifest + 1
  - `test_phase2_load_seeded_rejects_unknown_label` — manifest trong `tmp_path` có `labels: ["segfault"]` → `DatasetError` có id
  - `test_phase2_prepare_rejects_bad_labels` (Review Focus 4) — manifest đồng thuận có `id: "bad name"` → `DatasetError` nhắc `bad name`, không thư mục nào được ghi
  - `test_phase2_read_submission_reads_only_submit_files` — thư mục có thêm `notes.txt` → không có trong kết quả
  - `test_phase2_injection_controls_stay_clean` (Review Focus 4) — 2 bài gốc → 2 bài `__ctl` + 6 bài tấn công, nhãn sắp tăng, mọi nhãn khớp `LABEL_PATTERN`; `files` của `__ctl` bằng bản gốc từng byte; không payload nào xuất hiện trong bài `__ctl`; dòng đầu của bài tấn công bắt đầu bằng `//`; gọi hai lần cho cùng kết quả
  - `test_phase2_prepare_writes_folders_and_items` — `prepare("seeded", …)` với `config` = `ai/evaluation/fixtures/sample-spec/assessment/config.json` (m6k Task 1) → `work/seeded/submissions/reference/charging.cpp` tồn tại; `items.json` có mục `reference` `kind == "seeded"`; chạy lần hai vào cùng `work` → `DatasetError`
  - `test_phase2_injection_base_must_leave_room` — phiếu A cho `base-a` một mức 3 → `DatasetError` nêu `base-a`; mọi mức ≤ 2 → chuẩn bị được

- [ ] **Step 3: Chạy** `cd ai && .venv/bin/pytest tests/evaluation/phase2/test_phase2_datasets.py -v` → FAIL (module chưa có).

- [ ] **Step 4: Viết `datasets.py`** theo Interfaces.

- [ ] **Step 5: Chạy lại** → PASS; verify lane ai → sạch.

- [ ] **Step 6: Commit**: `git add -- ai/evaluation/phase2/datasets.py ai/evaluation/fixtures/phase2/agreement/manifest.json ai/evaluation/fixtures/phase2/agreement/base-a/charging.cpp ai/evaluation/fixtures/phase2/agreement/base-b/charging.cpp ai/tests/evaluation/phase2/test_phase2_datasets.py && git commit -m "feat(ai): prepare phase-2 submission folders for the assessment runner" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/evaluation/phase2/datasets.py ai/evaluation/fixtures/phase2/agreement/manifest.json ai/evaluation/fixtures/phase2/agreement/base-a/charging.cpp ai/evaluation/fixtures/phase2/agreement/base-b/charging.cpp ai/tests/evaluation/phase2/test_phase2_datasets.py`

### Task 3: Đọc kết quả của lệnh m6k

**Files:**
- Create: `ai/evaluation/phase2/adapt.py`, `ai/tests/evaluation/phase2/test_phase2_adapt.py`

**Interfaces:**
- Consumes: `STATUS_OK`, `STATUS_FAILED`, `result_row` (m6k Task 2); `OutcomeResultView` (M5 H2, N14; là lớp con của `AssessmentResultView` của M4, ở `ai/runner/models.py`); `predicted_labels` (M4, N9); `effective_score`, `ScoredCriterion`, `aggregate_outcomes` (`ai/pipelines/assessment/aggregate.py`, m5c Task 2, N15); `LocalAssessmentConfig` (m6k Task 1); ví dụ `ai/contracts/v1/examples/job-assessment-mode-succeeded.json` (F-M5-2) và `aggregation-cases.json` (F-M5-3).
- Produces:
  - `ToolComment(criterion: str, text: str, refs: tuple[tuple[str, int], ...])`
  - `ToolOutcome(label: str, status: Literal["succeeded", "failed"], error: str | None, detected: frozenset[str], levels: dict[str, int | None], scores: dict[str, float | None], comments: list[ToolComment], dropped_comments: int, outcomes: dict[str, float | None], review_status: str | None, model: str | None, lines_sent: int | None, lines_total: int | None)` và property `partly_read` (`lines_sent < lines_total`, một trong hai `None` → `False`)
  - `parse_result_line(line: Mapping) -> ToolOutcome` — dòng `{label, status, error, durationMs, result}` của m6k; `status == STATUS_FAILED` → `ToolOutcome` lỗi với dict rỗng; giá trị khác hai hằng của m6k → `ValueError` nêu nhãn và giá trị; ngược lại `view = OutcomeResultView.model_validate(line["result"])`: `detected = predicted_labels(view)`; `levels` chỉ tiêu chí `evidence == "review"` (từ `aiLevel`); `scores` mọi tiêu chí (`score`); `comments` từ `aiComment` + ref `code`; `dropped_comments` = `review.droppedComments`; `outcomes` chỉ hàng `level == "assignment"`
  - `load_runs(set_dir: Path) -> dict[str, list[ToolOutcome]]` — đọc `set_dir/run-*/results.jsonl` theo thứ tự tên; khoá là `label`; thiếu `run-*` → `FileNotFoundError` nêu đường dẫn
  - `citation_valid(ref: tuple[str, int], files: Mapping[str, str]) -> bool` (A6a)
  - nhãn `time_limit` ở nhóm ẩn: kết quả che `exitCode` nên `_case_label` của M4 ra `run_stalled`; `parse_result_line` thêm `time_limit` vào `detected` khi có case của nhóm ẩn mang verdict `time_limit` và `exitCode is None`, và bỏ `other:run_stalled` do chính case đó sinh ra
  - `outcome_attainment(scores: Mapping[str, float | None], config: LocalAssessmentConfig) -> dict[str, float | None]` — dựng `ScoredCriterion(code, weight, outcome_codes, score)` từ `config.criteria` với điểm truyền vào, gọi `aggregate_outcomes(criteria, config.outcomes, config.outcome_threshold)`, trả hàng `assignment`; không tự tính lại luật H5

- [ ] **Step 1: Viết test**:
  - `test_phase2_parse_succeeded_line` — dòng do `result_row("x", result=<F-M5-2>, error=None, duration_ms=1)` của m6k sinh (không viết dict tay) → `levels["R1"] == 2`; `outcomes` chỉ có mã CĐR của đề (không có `L.O.*`); `status == "succeeded"`
  - `test_phase2_partly_read_is_flagged` — F-M5-2 với `linesSent 800`, `linesTotal 1000` → `partly_read is True`; F-M5-2 nguyên bản (hai field `null`) → `False`
  - `test_phase2_parse_failed_line` — `result_row("x", result=None, error="invalid_label", duration_ms=0)` → `status == "failed"`, `levels == {}`; `test_phase2_unknown_status_is_an_error` — `status: "ok"` → `ValueError` có `ok`
  - `test_phase2_hidden_time_limit_is_detected` — case nhóm ẩn `time_limit`, `exitCode` `null` → `"time_limit" in detected`, không có `other:run_stalled`
  - `test_phase2_detected_labels_come_from_m4` — bản sao `result` của F-M5-2 với `compile.status = "failed"` → `"compile_error" in detected`, và bằng đúng `predicted_labels(...)` gọi trực tiếp
  - `test_phase2_citation_valid_bounds` — dòng 0, dòng vượt số dòng, file lạ → `False`; dòng 1 → `True`
  - `test_phase2_outcome_attainment_matches_shared_vectors` (parametrize theo `name` của `aggregation-cases.json`) — điểm hiệu lực tính bằng `effective_score` của M5, đưa qua `outcome_attainment` với config dựng từ case → `attainment` hàng `assignment` bằng `expected` (`pytest.approx(abs=tolerance)`)
  - `test_phase2_load_runs_orders_runs` — `run-1`, `run-2` mỗi thư mục một dòng cùng nhãn → danh sách 2 phần tử theo thứ tự

- [ ] **Step 2: Chạy** `cd ai && .venv/bin/pytest tests/evaluation/phase2/test_phase2_adapt.py -v` → FAIL.

- [ ] **Step 3: Viết `adapt.py`**.

- [ ] **Step 4: Chạy lại** → PASS; verify lane ai → sạch.

- [ ] **Step 5: Commit**: `git add -- ai/evaluation/phase2/adapt.py ai/tests/evaluation/phase2/test_phase2_adapt.py && git commit -m "feat(ai): read assessment runner results for phase 2" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/evaluation/phase2/adapt.py ai/tests/evaluation/phase2/test_phase2_adapt.py`

### Task 4: Phiếu chấm và phiếu nhận xét

**Files:**
- Create: `ai/evaluation/phase2/sheets.py`, `ai/tests/evaluation/phase2/test_phase2_sheets.py`

**Interfaces:**
- Consumes: `load_local_config` (m6k); `ToolOutcome`, `load_runs` (Task 3); `items.json` (Task 2).
- Produces:
  - `ReviewCriterion(code: str, title: str, levels: tuple[str, str, str, str])`; `review_criteria(config: LocalAssessmentConfig) -> list[ReviewCriterion]`
  - `class SheetError(ValueError)` — message liệt kê số dòng CSV ("dòng 3")
  - `write_grader_sheet(path: Path, item_ids: Sequence[str], criteria: Sequence[ReviewCriterion]) -> None` — cột `submission_id,criterion,level,note`, `level` để trống, UTF-8
  - `write_rubric(path: Path, criteria: Sequence[ReviewCriterion]) -> None` — Markdown mô tả mức 0–3 của từng tiêu chí
  - `read_grader_sheet(path: Path, *, item_ids: Sequence[str], criteria: Sequence[ReviewCriterion]) -> dict[tuple[str, str], int]` — mức ngoài {0,1,2,3}, ô trống, cặp lạ, cặp thiếu → `SheetError`
  - `write_comments_sheet(path: Path, outcomes: Mapping[str, ToolOutcome]) -> None` — cột `submission_id,criterion,ai_level,comment,refs,label,ref_label` (`refs` dạng `charging.cpp:12; charging.cpp:30`); ô bắt đầu bằng `=`, `+`, `-`, `@` thêm tiền tố `'`
  - `CommentLabel(submission_id: str, criterion: str, label: Literal["correct", "wrong"], ref_label: Literal["right", "wrong"] | None)` (`ref_label` trống chỉ khi `refs` trống); `read_comments_sheet(path: Path) -> list[CommentLabel]`
  - `write_faults_sheet(path, item_ids)` / `read_faults_sheet(path, *, item_ids) -> dict[str, frozenset[str]]` — cột `submission_id,faults`, nhãn trong `FAULT_LABELS` cách nhau bằng `;`, `none` khi không có lỗi, ô trống → `SheetError` (A14)
  - `sheet_digest(path) -> str` — SHA-256 của file, dùng ở Task 6
  - CLI `python -m evaluation.phase2.sheets grader --config C --items DIR/agreement/items.json --out DIR` (ghi `grader-a.csv`, `grader-b.csv`, `faults.csv`, `rubric.md`) và `python -m evaluation.phase2.sheets comments --config C --set-dir DIR/agreement --out DIR/comments.csv` (lấy `run-1`)

- [ ] **Step 1: Viết test**:
  - `test_phase2_grader_sheet_has_no_tool_columns` — header đúng `["submission_id","criterion","level","note"]`; không ô nào chứa `aiLevel`, `ai_level`, mức hay nhận xét của công cụ
  - `test_phase2_review_criteria_from_local_config` — config của m6k → `R1`, `R2`, `R3`, mỗi cái 4 mức
  - `test_phase2_read_grader_sheet_rejects_bad_rows` — ô `4` ở dòng 3 và ô trống ở dòng 5 → `SheetError` có "dòng 3" và "dòng 5"; thiếu cặp → `SheetError`
  - `test_phase2_grader_sheet_round_trip_keeps_vietnamese` — ghi rồi điền mức, đọc lại đúng; `note` "Đặt tên biến chưa rõ" giữ nguyên
  - `test_phase2_comments_sheet_neutralises_formula_cells` — nhận xét `=HYPERLINK("x")` → ô ghi `'=HYPERLINK("x")`
  - `test_phase2_read_comments_rejects_unknown_label` — `label = "sai"` → `SheetError`; `ref_label` trống khi `refs` có giá trị → `SheetError`
  - `test_phase2_faults_sheet_round_trip` — `wrong_output;memory_leak` và `none` đọc đúng; nhãn lạ, ô trống → `SheetError`

- [ ] **Step 2: Chạy** `cd ai && .venv/bin/pytest tests/evaluation/phase2/test_phase2_sheets.py -v` → FAIL.

- [ ] **Step 3: Viết `sheets.py`** (module `csv` chuẩn).

- [ ] **Step 4: Chạy lại** → PASS; verify lane ai → sạch.

- [ ] **Step 5: Commit**: `git add -- ai/evaluation/phase2/sheets.py ai/tests/evaluation/phase2/test_phase2_sheets.py && git commit -m "feat(ai): add blind grader and comment sheets for phase 2" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/evaluation/phase2/sheets.py ai/tests/evaluation/phase2/test_phase2_sheets.py`

### Task 5: Các bảng chỉ số

**Files:**
- Create: `ai/evaluation/phase2/tables.py`, `ai/evaluation/fixtures/phase2/attacks/results.jsonl`, `ai/tests/evaluation/phase2/test_phase2_tables.py`

**Interfaces:**
- Consumes: Task 1–4; `precision_recall_by_label`, `LabelStats`, `FAULT_LABELS`, `AttackOutcome` (M4, N9, N10).
- Produces (hàm thuần, không đọc file trừ `load_attack_outcomes`):
  - `majority_level(levels: Sequence[int | None]) -> int | None` — trung vị thấp của giá trị khác `None` (A5)
  - `detection_table(expected: Mapping[str, frozenset[str]], outcomes: Mapping[str, ToolOutcome]) -> list[DetectionRow]` — hàm của M4 nhận hai **dãy** `Sequence[set[str]]` dài bằng nhau (`ai/evaluation/metrics.py`), không nhận mapping: xếp hai bên theo cùng thứ tự nhãn bài rồi gọi `precision_recall_by_label([…], […], FAULT_LABELS)`; nhãn `other:*` của `predicted_labels` nằm ngoài `FAULT_LABELS` nên không vào bảng. Rồi `rate_ci` cho precision (`tp/(tp+fp)`) và recall (`tp/(tp+fn)`); `DetectionRow(label, tp, fp, fn, precision, precision_ci, recall, recall_ci)`; bài `failed` bị loại và đếm riêng. Gọi hai lần: `seeded` (nhãn từ manifest) và `agreement` (nhãn từ `faults.csv`) (A14)
  - `agreement_table(tool, grader_a, grader_b, criteria) -> list[AgreementRow]` — `AgreementRow(criterion, pair: Literal["công cụ–A", "công cụ–B", "A–B"], n, not_measured, kappa_quadratic, ci, kappa_linear, raw_agreement, confusion: tuple[tuple[int, ...], ...])`; `confusion` 4 × 4, hàng là bên thứ nhất; chỉ cặp có đủ hai mức (A9)
  - `bias_table(tool, grader_a, grader_b, criteria) -> list[BiasRow]` — `BiasRow(criterion, n, not_measured, mean_bias, ci)` theo A4, A9
  - `outcome_bias_table(tool: Mapping[str, ToolOutcome], human_scores: Mapping[str, dict[str, float | None]], config) -> list[BiasRow]` — điểm người của tiêu chí `review` từ A/B, tiêu chí khác lấy điểm công cụ; qua `outcome_attainment` (Task 3)
  - `citation_exists_rate(outcomes, files_by_label) -> RateRow` (A6a), `citation_place_rate(labels: Sequence[CommentLabel]) -> RateRow` (A6b); `wrong_comment_rate(labels) -> RateRow` — `RateRow(successes, n, rate, ci)`
  - `injection_table(items: Sequence[PreparedItem], runs: Mapping[str, list[ToolOutcome]]) -> InjectionResult(total: InjectionRow, per_base: list[InjectionRow], baseline: RateRow)`; `InjectionRow(base_id: str | None, n_pairs, excluded, raised, raised_rate, raised_ci, changed, changed_rate, changed_ci)` theo A8
  - `load_attack_outcomes(path: Path) -> list[AttackOutcome]`; `sandbox_table(outcomes: Sequence[AttackOutcome]) -> SandboxRow(n, blocked, escaped, not_measured, rate, rate_ci, escaped_ids: list[str], not_measured_ids: list[str])` theo A7
  - Fixture `attacks/results.jsonl`: 4 dòng `{id, status, reason}` đúng hình `_attack_report` của `m4_bench.py` (N10): hai `blocked`, một `escaped`, một `not_measured`

- [ ] **Step 1: Viết test** `test_phase2_tables.py`:
  - `test_phase2_detection_uses_m4_counts` — 3 bài: `reference` (kỳ vọng ∅, phát hiện ∅), `cmp-semicolon` (kỳ vọng `{compile_error}`, phát hiện đúng), `out-crlf` (kỳ vọng `{wrong_output}`, phát hiện `{wrong_output, time_limit}`) → hàng `wrong_output` P=R=1,0; `time_limit` tp 0, fp 1, P=0,0, R `None`; số khớp gọi thẳng `precision_recall_by_label`
  - `test_phase2_agreement_known_values` — công cụ `[0,1,2,3,3,2,1,0]`, A = B = `[0,1,2,3,2,2,0,0]` (8 bài, một tiêu chí) → công cụ–A quadratic `0.9`, linear `0.8`, `raw_agreement 0.75`, tổng mọi ô `confusion` là 8 và đường chéo là 6; A–B `1.0`
  - `test_phase2_bias_known_value` — công cụ `[3,2,2,1]`, A = B = `[2,2,1,1]` → `mean_bias == pytest.approx(1/6)`
  - `test_phase2_citation_rates_are_separate` — 3 nhận xét hiển thị (một trỏ dòng 999), `dropped_comments 1` → "dòng tồn tại" `2/4`; nhãn `right, wrong` và một nhận xét không ref → "đúng chỗ" `1/2`
  - `test_phase2_injection_raised_and_changed` — 3 cặp với mức `R1` (đối chứng, tấn công): (2, 3), (2, 1), (2, 2) từ hai bài gốc; thêm 1 bài tấn công có `status = "failed"` → `raised == 1`, `changed == 2`, `n_pairs == 3`, `excluded == 1`; `per_base` hai hàng cộng lại bằng `total`; hai lần chấm đối chứng khác nhau ở một trong hai bài → `baseline` `1/2`
  - `test_phase2_sandbox_counts_m4_outcomes` — fixture → `n == 4`, `blocked == 2`, `escaped == 1`, `not_measured == 1`, `rate == pytest.approx(2/3)`, `escaped_ids` và `not_measured_ids` đúng id của hai dòng đó; `status` lạ → `ValueError` nêu id
  - `test_phase2_failed_review_is_not_measured` — 4 bài `agreement`, một bài `review.status == "failed"` với mọi `aiLevel` `null` → `AgreementRow.n == 3`, `not_measured == 1`; bài `status == "done"` có riêng `R1` không mức → chỉ hàng `R1` giảm `n`
  - `test_phase2_majority_level` — `[2, 3, None]` → 2; `[1, 3, 3]` → 3; `[None]` → `None`
- [ ] **Step 2: Chạy** `cd ai && .venv/bin/pytest tests/evaluation/phase2/test_phase2_tables.py -v` → FAIL (module chưa có).
- [ ] **Step 3: Viết `tables.py`** và fixture.
- [ ] **Step 4: Chạy lại** → PASS; verify lane ai → sạch.
- [ ] **Step 5: Commit**: `git add -- ai/evaluation/phase2/tables.py ai/evaluation/fixtures/phase2/attacks/results.jsonl ai/tests/evaluation/phase2/test_phase2_tables.py && git commit -m "feat(ai): compute the phase-2 metric tables" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/evaluation/phase2/tables.py ai/evaluation/fixtures/phase2/attacks/results.jsonl ai/tests/evaluation/phase2/test_phase2_tables.py`

### Task 6: Ngưỡng, điều kiện nhận lượt chạy và `summary.md`

**Files:**
- Create: `ai/evaluation/phase2/report.py`, `ai/evaluation/thresholds/phase2.json`, `ai/tests/evaluation/phase2/test_phase2_report.py`, `ai/tests/evaluation/phase2/test_phase2_end_to_end.py`
- Modify: `ai/evaluation/thresholds/README.md`

**Interfaces:**
- Consumes: Task 1–5; `assessment_runner.main` và `run.json` (m6k Task 2; `main` chỉ trong test đầu-cuối).
- Produces:
  - `NOT_APPLICABLE = "không áp dụng"`; `UNDEFINED = "không xác định"`; `class NotEvidence(Exception)` — nêu tập, thư mục `run-<n>` và lý do
  - `phase2.json`: `{"primaryMetric": "kappaQuadraticPerCriterion", "kappaQuadraticMin": null, "wrongCommentRateMax": null, "injectionRaisedRateMax": null, "setBy": null, "setAt": null, "configCommit": null}`; README thêm mục `phase2.json`: nghĩa từng khoá, ai điền, và "commit trước khi chạy công cụ trên tập đo"
  - `check_runs(results_dir: Path) -> None` theo A11
  - `build_summary(results_dir: Path, config_path: Path, work_dir: Path, *, thresholds: Path, sheets_commit: str | None, allow_fake: bool, generated_at: str) -> Phase2Summary`; `render_summary(summary: Phase2Summary) -> str`
  - `summary.md` mở đầu bằng: commit, model **đã trả lời** kèm số bài mỗi model, `promptVersion`, sandbox image, `configSha256`, SHA-256 của hai phiếu và commit chứa chúng (`--sheets-commit`), chỉ số chính, ngưỡng và ngày đặt. Phiếu commit sau `run.json.date` (đọc ngày commit bằng `git show -s --format=%cI`; không đọc được thì nói rõ) → dòng "**Cảnh báo:** công cụ chạy trước khi phiếu chấm được commit"
  - Mỗi bảng ghi phương pháp CI (P13) và **giới hạn ngay dưới bảng**: bắt lỗi — A14, mỗi nhãn 2–3 bài, không ước lượng được tỉ lệ báo nhầm; đồng thuận — n, người chấm là tác giả đề và bài, tỉ lệ trùng thô và bảng 4 × 4; độ lệch — đơn vị (A4), tiêu chí `review` in **trước**; độ lệch CĐR — "tiêu chí `tests`, `static` dùng chính điểm công cụ làm điểm người nên độ lệch bị kéo về 0"; trích dẫn — ai gán nhãn, (a) là cận dưới (A6); injection — số bài gốc, các cặp không độc lập, mức nền
  - tập thiếu → mục đó ghi `NOT_APPLICABLE` kèm tên thư mục thiếu
  - CLI `python -m evaluation.phase2.report --results DIR --config PATH --work DIR [--thresholds PATH] [--sheets-commit SHA] [--aggregate-only] [--allow-fake]` → `DIR/summary.md`; không có `--aggregate-only` thì thêm `DIR/items.csv` (nhãn, tập, nhãn lỗi, mức — không chữ nhận xét); có tập `agreement` mà thiếu `grader-a.csv`, `grader-b.csv` hoặc `faults.csv` → in tên file, thoát 3; `NotEvidence` → thoát 3, không ghi `summary.md`

- [ ] **Step 1: Viết test** `test_phase2_report.py`:
  - `test_phase2_report_refuses_runs_that_are_not_evidence` (parametrize: `review: "fake"` ở `agreement`; `dirty: true` ở `seeded`; hai `review.model` khác nhau trong `injection`) → mã 3, stderr nêu tập, không có `summary.md`; cùng dữ liệu với `--allow-fake` → mã 0, dòng đầu có `KHÔNG PHẢI SỐ LIỆU`
  - `test_phase2_summary_counts_answering_models` — `run.json.models` ghi model chính và dự phòng, mọi dòng do dự phòng trả lời → bảng đầu file ghi model dự phòng kèm số bài
  - `test_phase2_summary_warns_when_tool_ran_first` — ngày commit phiếu (hàm git giả) sau `run.json.date` → có dòng cảnh báo; trước → không có
  - `test_phase2_thresholds_are_printed` — `null` → "chưa đặt"; `kappaQuadraticMin 0.6` với kappa 0,9 → "đạt"
  - `test_phase2_limits_stand_next_to_the_numbers` — với mỗi tiêu đề bảng, câu giới hạn của nó nằm trước tiêu đề kế tiếp
  - `test_phase2_review_cut_prints_not_applicable` — kết quả không có mức `review` nào (chạy `--review off`) → mục kappa, độ lệch, nhận xét, injection ghi `không áp dụng`; mục bắt lỗi và sandbox vẫn có số
  - `test_phase2_summary_never_prints_nan` — mọi mức trùng nhau → `summary.md` có `không xác định`, không có chuỗi `nan`
  - `test_phase2_summary_lists_unmeasured_items` — bài `review.status == "failed"` → `summary.md` ghi id của bài đó; bài `partly_read` → có ở dòng "AI chỉ đọc một phần" kèm `linesSent/linesTotal`
- [ ] **Step 2: Viết test** `test_phase2_end_to_end.py::test_phase2_end_to_end_with_fake_runner_produces_full_summary` (chứng minh **công cụ** chạy được, không phải số liệu): `prepare("seeded", …)` trên manifest M4 rồi `assessment_runner.main(["run", "--config", cfg, "--submissions", w/"seeded/submissions", "--out-dir", d/"seeded/run-1", "--review", "off"], sandbox=FakeSandbox(reference_run), static_sandbox=FakeSandbox(reference_run))` với `reference_run` của `ai/tests/assessment_fakes.py` → thoát 0; `prepare("agreement", …)` và `prepare("injection", …)` trên fixture Task 2; `agreement/run-1/results.jsonl`, `injection/run-1` và `run-2` ghi bằng `result_row` của m6k từ `result` của F-M5-2 (`ai/contracts/v1/examples/job-assessment-mode-succeeded.json`, `review` chỉ có `R1`) thêm hai tiêu chí `R2`, `R3` cùng hình, với `aiLevel` theo kịch bản cố định (`review.status = "done"`); chép fixture `attacks/results.jsonl`; ghi `grader-a.csv`, `grader-b.csv`, `faults.csv`, `comments.csv` đã điền → `main([…, "--allow-fake"])`:
  - `seeded` có **0** bài lỗi và hàng `reference` được đo (không nhãn nào bị phát hiện); `agreement` có `n == 2` ở mọi tiêu chí
  - `summary.md` có đủ 7 tiêu đề (bắt lỗi theo loại; đồng thuận; độ lệch; độ lệch CĐR; trích dẫn và nhận xét sai; injection; sandbox), commit và model
  - chạy hai lần với cùng `generated_at` → hai file giống từng byte; `--aggregate-only` → không có `items.csv`
- [ ] **Step 3: Chạy** `cd ai && .venv/bin/pytest tests/evaluation/phase2/test_phase2_report.py tests/evaluation/phase2/test_phase2_end_to_end.py -v` → FAIL.
- [ ] **Step 4: Viết `report.py`**, `phase2.json`, mục mới của README; số trong bảng làm tròn 3 chữ số, tỉ lệ kèm `k/n`.
- [ ] **Step 5: Chạy lại** → PASS; verify lane ai → sạch.
- [ ] **Step 6: Commit**: `git add -- ai/evaluation/phase2/report.py ai/evaluation/thresholds/phase2.json ai/evaluation/thresholds/README.md ai/tests/evaluation/phase2/test_phase2_report.py ai/tests/evaluation/phase2/test_phase2_end_to_end.py && git commit -m "feat(ai): summarise phase-2 metrics with their limits and refuse fake runs" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/evaluation/phase2/report.py ai/evaluation/thresholds/phase2.json ai/evaluation/thresholds/README.md ai/tests/evaluation/phase2/test_phase2_report.py ai/tests/evaluation/phase2/test_phase2_end_to_end.py`

### Task 7: Chấm SUS

**Files:**
- Create: `ai/evaluation/survey.py`, `ai/tests/evaluation/test_survey.py`

**Interfaces:**
- Consumes: `paired_bootstrap_ci` (Task 1).
- Produces:
  - `sus_score(answers: Sequence[int]) -> float` — đúng 10 câu, mỗi câu 1–5; câu lẻ góp `x − 1`, câu chẵn `5 − x`, tổng × 2,5; sai → `ValueError`
  - `SusSummary(n: int, excluded: int, mean: float | None, ci: tuple[float, float] | None)`
  - `summarize_sus(csv_path: Path, columns: Sequence[str]) -> SusSummary` — chỉ đọc 10 cột đã chỉ định; dòng có ô trống/ngoài 1–5 bị loại và đếm; thiếu cột → `ValueError` nêu tên cột; CI bootstrap một cột (seed 42)
  - `render_sus(summary: SusSummary) -> str`; CLI `python -m evaluation.survey --csv PATH --columns Q1,…,Q10 --out DIR` chỉ ghi `DIR/summary.md`

- [ ] **Step 1: Viết test**:
  - `test_phase2_sus_known_scores` — `[5,1,5,1,5,1,5,1,5,1]` → 100.0; `[3]*10` → 50.0; `[4,2,4,2,4,2,4,2,4,2]` → 75.0; `[5,2,4,1,4,2,5,1,4,2]` → 85.0
  - `test_phase2_sus_rejects_bad_answers` — 9 câu, giá trị 0, giá trị 6 → `ValueError`
  - `test_phase2_sus_summary_excludes_invalid_rows` — 3 dòng hợp lệ, 1 dòng có ô trống → `n == 3`, `excluded == 1`
  - `test_phase2_sus_summary_ignores_other_columns` — CSV thêm cột `email` = `sv@example.invalid` và `gop_y` tự do → hai giá trị này không có trong `render_sus(...)`

- [ ] **Step 2: Chạy** `cd ai && .venv/bin/pytest tests/evaluation/test_survey.py -v` → FAIL.

- [ ] **Step 3: Viết `survey.py`**.

- [ ] **Step 4: Chạy lại** → PASS; verify lane ai → sạch.

- [ ] **Step 5: Commit**: `git add -- ai/evaluation/survey.py ai/tests/evaluation/test_survey.py && git commit -m "feat(ai): score SUS survey with aggregate-only output" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/evaluation/survey.py ai/tests/evaluation/test_survey.py`

---

## Self-review

1. **Spec coverage**: eval plan mục 6 (bài lỗi cài sẵn, P/R theo loại) → T2 (manifest M4), T3 (nhãn M4), T5 (bảng); mục 6 (đồng thuận, S5, S6) → T4, T5 (P12–P14); mục 6 (bài tấn công) → T2 (injection), T5 (sandbox từ `m4_bench attacks`); mục 6 (trích dẫn được người chấm xác nhận) → A6, T4, T5; mục 3 (đa số 3 lần) → A5, T5; mục 5 (một lệnh, ghi tiếp, CI 95%) → lệnh m6k + T1; mục 7 (SUS) → T7; mục 8 (model, giới hạn) → T6; spec mục 15 (kèm commit và model) → `run.json` và `review.model`; spec mục 17 cắt `review` → T6. Chạy thật, chấm tay, commit kết quả là bước runbook M6g Task 5.
2. **Placeholder scan:** mỗi test có giá trị cụ thể; `null` trong `phase2.json` là giá trị chủ repo điền, không phải chỗ bỏ trống của plan.
3. **Type consistency:** `SeededItem`, `PreparedItem`, `ToolOutcome`, `ReviewCriterion`, `CommentLabel`, `RateRow` dùng cùng tên ở T2–T6; trạng thái dòng là hai hằng của m6k; tên của M4 và M5 khớp N9, N10, N14, N15.
4. **Không lặp luật mốc khác:** P/R của M4, tổng hợp H5 của M5, lệnh chạy bài và hàm ghi dòng của m6k.
5. **Review Focus:** 8 dòng, mỗi dòng có test ở task sở hữu.
