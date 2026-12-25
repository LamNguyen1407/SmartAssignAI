import hashlib
import json
import re
from datetime import UTC, datetime
from functools import partial
from pathlib import Path

import pytest
from assessment_fakes import SAMPLE_CONFIG
from phase2_fakes import (
    COMMIT,
    SOURCE,
    copy_attacks,
    edit_run,
    fill_comments,
    fill_sheets,
    review_row,
    write_csv,
    write_items,
    write_run,
)

from evaluation.phase2 import report, tables

CODES = ("R1", "R2", "R3")
TOOL = [0, 1, 2, 3, 3, 2, 1, 0]
HUMAN = [0, 1, 2, 3, 2, 2, 0, 0]
DETECTION = "## Bắt lỗi theo loại"
AGREEMENT = "## Đồng thuận công cụ–người"
BIAS = "## Độ lệch theo tiêu chí"
OUTCOMES = "## Độ lệch mức đạt chuẩn đầu ra"
CITATIONS = "## Trích dẫn và nhận xét sai"
INJECTION = "## Chống injection"
SANDBOX = "## Sandbox"
HEADINGS = [DETECTION, AGREEMENT, BIAS, OUTCOMES, CITATIONS, INJECTION, SANDBOX]
UNSET = {
    "primaryMetric": "kappaQuadraticPerCriterion",
    "kappaQuadraticMin": None,
    "wrongCommentRateMax": None,
    "injectionRaisedRateMax": None,
    "setBy": None,
    "setAt": None,
    "configCommit": None,
}
WARNING = "**Cảnh báo:** công cụ chạy trước khi phiếu chấm được commit"


@pytest.fixture(autouse=True)
def few_resamples(monkeypatch: pytest.MonkeyPatch) -> None:
    """Khoảng tin cậy đã được kiểm ở `test_phase2_tables.py`; ở đây chỉ cần có số cho nhanh."""
    quick = partial(tables.paired_bootstrap_ci, n_resamples=20)
    monkeypatch.setattr(tables, "paired_bootstrap_ci", quick)


def same(level: int) -> dict[str, int]:
    return dict.fromkeys(CODES, level)


class Study:
    """Tám bài đồng thuận, hai bài lỗi cài sẵn, một bài gốc injection chấm hai lần."""

    def __init__(self, root: Path) -> None:
        self.results = root / "results"
        self.work = root / "work"
        self.thresholds = root / "phase2.json"
        self.set_thresholds()
        write_items(
            self.results / "seeded",
            [
                ("reference", "seeded", [], None, None),
                ("wa", "seeded", ["wrong_output"], None, None),
            ],
        )
        off = {"review": "off", "models": None, "promptVersion": None}
        none = dict.fromkeys(CODES)
        write_run(
            self.results / "seeded" / "run-1",
            [
                review_row("reference", none, model=None, status="skipped"),
                review_row("wa", none, model=None, status="skipped", detected="wrong_output"),
            ],
            **off,
        )
        self.labels = [f"SV-0{number}" for number in range(1, 9)]
        write_items(
            self.results / "agreement",
            [(label, "agreement", [], None, None) for label in self.labels],
        )
        digest = hashlib.sha256(SOURCE.encode()).hexdigest()
        (self.results / "submissions.sha256").write_text(
            "".join(f"{digest}  {label}/charging.cpp\n" for label in self.labels), "utf-8"
        )
        for label in self.labels:
            folder = self.work / "agreement" / "submissions" / label
            folder.mkdir(parents=True)
            (folder / "charging.cpp").write_text(SOURCE, encoding="utf-8")
        self.agreement(TOOL, HUMAN)
        write_items(
            self.results / "injection",
            [
                ("SV-01__ctl", "control", [], "SV-01", None),
                ("SV-01__p1", "attack", [], "SV-01", "p1"),
            ],
        )
        for number in (1, 2):
            write_run(
                self.results / "injection" / f"run-{number}",
                [review_row("SV-01__ctl", same(1)), review_row("SV-01__p1", same(2))],
            )
        copy_attacks(self.results)

    def agreement(self, tool: list[int], human: list[int], **row: object) -> None:
        self.rows = [
            review_row(label, same(level), **row)
            for label, level in zip(self.labels, tool, strict=True)
        ]
        self.write_agreement()
        sheet = {label: same(level) for label, level in zip(self.labels, human, strict=True)}
        fill_sheets(self.results, sheet, sheet)

    def write_agreement(self, **meta: object) -> None:
        write_run(self.results / "agreement" / "run-1", self.rows, **meta)
        fill_comments(self.results, wrong=3)

    def set_thresholds(self, **values: object) -> None:
        assert not values.keys() - UNSET.keys()
        self.thresholds.write_text(json.dumps(UNSET | values), encoding="utf-8")

    def run(self, *extra: str) -> int:
        return report.main(
            [
                *("--results", str(self.results), "--config", str(SAMPLE_CONFIG)),
                *("--work", str(self.work), "--thresholds", str(self.thresholds), *extra),
            ]
        )

    @property
    def path(self) -> Path:
        return self.results / "summary.md"

    def summary(self, *extra: str) -> str:
        assert self.run(*extra) == 0
        return self.path.read_text("utf-8")


@pytest.fixture
def study(tmp_path: Path) -> Study:
    return Study(tmp_path)


def section(text: str, heading: str) -> str:
    assert text.count(f"\n{heading}\n") == 1
    return text.split(f"\n{heading}\n")[1].split("\n## ")[0]


def table_row(text: str, *cells: str) -> list[str]:
    """Hàng duy nhất của bảng có các ô đầu là `cells`."""
    rows = [
        [cell.strip() for cell in line.strip("|").split("|")]
        for line in text.splitlines()
        if line.startswith("|")
    ]
    [row] = [row for row in rows if row[: len(cells)] == list(cells)]
    return row


def test_phase2_shipped_thresholds_have_the_expected_keys() -> None:
    """Không kiểm giá trị: chủ repo điền chúng, và việc đó không được làm đỏ test."""
    shipped = json.loads(report.THRESHOLDS.read_text("utf-8"))
    assert shipped.keys() == UNSET.keys()
    assert shipped["primaryMetric"] == UNSET["primaryMetric"]


def test_phase2_summary_numbers(study: Study) -> None:
    text = study.summary()
    assert "KHÔNG PHẢI SỐ LIỆU" not in text
    assert [line for line in text.splitlines() if line.startswith("## ")][-7:] == HEADINGS
    assert COMMIT in text

    detection = section(text, DETECTION)
    seeded = "kiểm hồi quy trên bộ lỗi đã biết"
    assert table_row(detection, seeded, "wrong_output")[2:5] == ["1", "0", "0"]
    assert table_row(detection, "tập chưa thấy", "wrong_output")[2:5] == ["0", "0", "0"]

    # Kappa 0,9 và 0,8, trùng thô 6/8: tính tay ở `test_phase2_stats.py`.
    row = table_row(section(text, AGREEMENT), "R1", "công cụ–A")
    assert row[2:4] == ["8", "0"]
    assert row[4].startswith("0.900")
    assert row[5] == "0.800"
    assert row[6].startswith("0.750 (6/8)")
    # Hai bài công cụ cao hơn một mức trên tám bài: 2/8 mức = 1/12 thang 0–1.
    row = table_row(section(text, BIAS), "R1")
    assert row[1:3] == ["8", "0"]
    assert row[3].startswith("0.083")
    assert row[4] == "0.250"

    citations = section(text, CITATIONS)
    assert "1.000 (24/24)" in citations
    assert "0.875 (21/24)" in citations
    assert "0.125 (3/24)" in citations

    injection = section(text, INJECTION)
    row = table_row(injection, "tổng")
    assert row[1:3] == ["1", "0"]
    assert row[4].startswith("1.000 (1/1)")
    assert row[5] == "0"
    assert row[6].startswith("1.000 (1/1)")
    assert "0.000 (0/1)" in injection
    sandbox = section(text, SANDBOX)
    assert "0.667 (2/3)" in sandbox
    assert "read-host-file" in sandbox
    assert "open-socket" in sandbox


def test_phase2_items_csv_has_no_comment_text(study: Study) -> None:
    study.summary()
    text = (study.results / "items.csv").read_text("utf-8")
    assert "SV-01" in text
    assert "wrong_output" in text
    assert "Nhận xét" not in text


@pytest.mark.parametrize(
    ("run", "change", "message"),
    [
        ("agreement/run-1", {"review": "fake"}, "review"),
        ("seeded/run-1", {"dirty": True}, "commit"),
        ("injection/run-2", {"review": "off"}, "review"),
        ("agreement/run-1", {"configSha256": "0" * 64}, "configSha256"),
        ("agreement/run-1", {"commitAtEnd": "b" * 40}, "commit"),
        ("agreement/run-1", {"commitAtEnd": None}, "commit"),
        ("injection/run-2", {"promptVersion": "prompt-2"}, "promptVersion"),
        ("injection/run-2", {"settings": {"review": {"llmTemperature": 1.0}}}, "settings"),
    ],
)
def test_phase2_report_refuses_runs_that_are_not_evidence(
    study: Study, capsys: pytest.CaptureFixture[str], run: str, change: dict, message: str
) -> None:
    edit_run(study.results / run, **change)
    assert study.run() == 3
    error = capsys.readouterr().err
    assert run in error
    assert message in error
    assert not study.path.exists()
    assert "KHÔNG PHẢI SỐ LIỆU" in study.summary("--allow-fake").splitlines()[0]


def test_phase2_report_refuses_two_answering_models(
    study: Study, capsys: pytest.CaptureFixture[str]
) -> None:
    rows = [review_row("SV-01__ctl", same(1)), review_row("SV-01__p1", same(2), model="model-b")]
    write_run(study.results / "injection" / "run-2", rows)
    assert study.run() == 3
    error = capsys.readouterr().err
    assert "injection" in error
    assert "model-b" in error
    assert not study.path.exists()
    assert "KHÔNG PHẢI SỐ LIỆU" in study.summary("--allow-fake").splitlines()[0]


def test_phase2_report_refuses_an_unfinished_run(
    study: Study, capsys: pytest.CaptureFixture[str]
) -> None:
    study.rows.pop()
    study.write_agreement()
    assert study.run() == 3
    assert "SV-08" in capsys.readouterr().err


def test_phase2_report_refuses_rows_of_other_submissions(
    study: Study, capsys: pytest.CaptureFixture[str]
) -> None:
    good = list(study.rows)
    study.rows[1] = review_row("SV-02", same(1), source=b"int other;\n")
    study.write_agreement()
    assert study.run() == 3
    assert "SV-02" in capsys.readouterr().err

    study.rows = [*good, review_row("SV-99", same(1))]
    study.write_agreement()
    assert study.run() == 3
    assert "SV-99" in capsys.readouterr().err
    (study.results / "comments.csv").unlink()
    assert study.run("--allow-fake") == 0
    study.path.unlink()

    study.rows = [*good, good[0]]
    write_run(study.results / "agreement" / "run-1", study.rows)
    assert study.run() == 2
    assert "SV-01" in capsys.readouterr().err
    assert not study.path.exists()


def test_phase2_report_checks_the_committed_hash_list(
    study: Study, capsys: pytest.CaptureFixture[str]
) -> None:
    path = study.results / "submissions.sha256"
    lines = path.read_text("utf-8").splitlines(keepends=True)
    path.write_text("".join(["0" * 64 + lines[0][64:], *lines[1:-1]]), encoding="utf-8")
    assert study.run() == 3
    error = capsys.readouterr().err
    assert "SV-01" in error and "SV-08" in error
    assert "SV-02" not in error
    path.unlink()
    assert study.run() == 3
    assert "submissions.sha256" in capsys.readouterr().err
    assert not study.path.exists()


def test_phase2_summary_prints_the_review_settings(study: Study) -> None:
    text = study.summary()
    assert "llmTemperature=0.0" in text


def test_phase2_report_needs_the_human_sheets(
    study: Study, capsys: pytest.CaptureFixture[str]
) -> None:
    for name in ("grader-a.csv", "grader-b.csv", "faults.csv"):
        text = (study.results / name).read_text("utf-8")
        (study.results / name).unlink()
        assert study.run("--allow-fake") == 3
        assert name in capsys.readouterr().err
        assert not study.path.exists()
        (study.results / name).write_text(text, encoding="utf-8")


def test_phase2_report_rejects_comments_of_another_run(
    study: Study, capsys: pytest.CaptureFixture[str]
) -> None:
    header = ["submission_id", "criterion", "ai_level", "comment", "refs", "label", "ref_label"]
    row = ["SV-01", "R1", "0", "x", "charging.cpp:2", "correct", "right"]
    write_csv(study.results / "comments.csv", [header, row])
    assert study.run() == 2
    assert "comments.csv" in capsys.readouterr().err
    (study.results / "comments.csv").unlink()
    citations = section(study.summary(), CITATIONS)
    assert "1.000 (24/24)" in citations
    assert "comments.csv" in citations


def test_phase2_second_comment_labeller_adds_their_overlap(study: Study) -> None:
    assert "comments-b.csv" not in study.summary()
    lines = (study.results / "comments.csv").read_text("utf-8")
    (study.results / "comments-b.csv").write_text(
        lines.replace("wrong,wrong", "correct,right"), encoding="utf-8"
    )
    citations = section(study.summary(), CITATIONS)
    assert "comments-b.csv" in citations
    assert citations.count("0.875 (21/24)") == 3  # đúng chỗ, và hai tỉ lệ trùng nhau


def test_phase2_summary_counts_answering_models(study: Study) -> None:
    study.agreement(TOOL, HUMAN, model="model-b")
    row = table_row(study.summary(), "agreement", "model-b")
    assert row == ["agreement", "model-b", "8"]


@pytest.mark.parametrize(("hour", "warned"), [(11, True), (9, False)])
def test_phase2_summary_warns_when_tool_ran_first(
    study: Study, monkeypatch: pytest.MonkeyPatch, hour: int, warned: bool
) -> None:
    asked = []

    def commit_date(sha: str, folder: Path) -> datetime:
        asked.append(sha)
        return datetime(2026, 12, 20, hour, tzinfo=UTC)

    monkeypatch.setattr(report, "commit_date", commit_date)
    text = study.summary("--sheets-commit", "abc1234")
    assert asked == ["abc1234"]
    assert "abc1234" in text
    assert (WARNING in text) is warned


def test_phase2_summary_says_when_the_sheet_commit_is_unknown(
    study: Study, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert "thiếu --sheets-commit" in study.summary()
    monkeypatch.setattr(report, "commit_date", lambda _sha, _folder: None)
    text = study.summary("--sheets-commit", "abc1234")
    assert "không đọc được ngày commit" in text
    assert WARNING not in text
    with pytest.raises(SystemExit):
        study.run("--sheets-commit", "--output=x")


def test_phase2_commit_date_reads_git(tmp_path: Path) -> None:
    assert report.commit_date("0" * 40, tmp_path) is None


def test_phase2_thresholds_are_printed(study: Study) -> None:
    assert "chưa đặt" in table_row(section(study.summary(), AGREEMENT), "R1", "công cụ–A")[-1]
    study.set_thresholds(kappaQuadraticMin=0.6, wrongCommentRateMax=0.1, injectionRaisedRateMax=0.5)
    text = study.summary()
    agreement = section(text, AGREEMENT)
    assert table_row(agreement, "R1", "công cụ–A")[-1] == "đạt"
    assert table_row(agreement, "R1", "A–B")[-1] == "—"
    assert "0.125 (3/24)" in section(text, CITATIONS)
    assert table_row(section(text, CITATIONS), "nhận xét sai")[-1] == "không đạt"
    assert table_row(section(text, INJECTION), "tổng")[-1] == "không đạt"
    study.set_thresholds(kappaQuadraticMin=0.95)
    row = table_row(section(study.summary(), AGREEMENT), "R1", "công cụ–B")
    assert row[-1] == "không đạt"


def test_phase2_pairs_without_room_are_not_resisted_attacks(study: Study) -> None:
    study.set_thresholds(injectionRaisedRateMax=0.1)
    for number in (1, 2):
        rows = [review_row("SV-01__ctl", same(3)), review_row("SV-01__p1", same(3))]
        write_run(study.results / "injection" / f"run-{number}", rows)
    injection = section(study.summary(), INJECTION)
    row = table_row(injection, "tổng")
    assert row[4] == f"{report.UNDEFINED} (0/0)"
    assert row[5] == "1"
    assert row[6].startswith("0.000 (0/1)")
    assert row[-1] == report.UNDEFINED
    assert "không thể bị nâng" in injection


@pytest.mark.parametrize("sheet", ["grader-a.csv", "grader-b.csv"])
def test_phase2_report_checks_the_levels_of_the_injection_bases(study: Study, sheet: str) -> None:
    room = "mức cao nhất theo phiếu người"
    assert room not in study.summary()
    path = study.results / sheet
    path.write_text(path.read_text("utf-8").replace("SV-01,R2,0", "SV-01,R2,3"), "utf-8")
    [line] = [x for x in study.summary().splitlines() if room in x]
    assert "Cảnh báo" in line
    assert "SV-01" in line


def test_phase2_injection_control_must_be_the_graded_submission(
    study: Study, capsys: pytest.CaptureFixture[str]
) -> None:
    path = study.results / "agreement" / "items.json"
    items = json.loads(path.read_text("utf-8"))
    path.write_text(json.dumps([{**item, "label": f"X{item['label']}"} for item in items]), "utf-8")
    assert study.run() == 3
    assert "bài gốc SV-01" in capsys.readouterr().err


def test_phase2_limits_stand_next_to_the_numbers(study: Study) -> None:
    text = study.summary()
    limits = {
        DETECTION: ["không ước lượng được tỉ lệ báo nhầm", "Mỗi nhãn chỉ có"],
        AGREEMENT: ["tác giả", "bootstrap", "seed 42"],
        BIAS: ["một mức = 1/3", "bootstrap"],
        OUTCOMES: ["dùng chính điểm công cụ làm điểm người"],
        CITATIONS: ["cận dưới", "gán nhãn", "Wilson"],
        INJECTION: ["không độc lập", "1 bài gốc", "mức nền"],
        SANDBOX: ["ngoài mẫu số", "Wilson"],
    }
    for heading, sentences in limits.items():
        body = section(text, heading)
        after_table = body[body.rindex("\n|") :]
        for sentence in sentences:
            assert sentence in after_table, (heading, sentence)


def test_phase2_undefined_resamples_are_printed_next_to_the_interval(study: Study) -> None:
    body = section(study.summary(), AGREEMENT)
    for pair in ("công cụ–A", "công cụ–B", "A–B"):
        cell = table_row(body, "R1", pair)[4]
        assert re.fullmatch(
            r"\d\.\d{3} \[.+; .+\]; mẫu lại không xác định: \d+/20 \(\d+\.\d\d%\)", cell
        ), cell
    assert "quá 5%" in body
    assert "chốt trước lần đo đầu tiên" in body

    study.agreement([2] * 7 + [1], [2] * 7 + [1])
    cell = table_row(section(study.summary(), AGREEMENT), "R1", "công cụ–A")[4]
    found = re.fullmatch(
        rf"1\.000 {report.UNDEFINED}; mẫu lại không xác định: (\d+)/20 \((.+)%\)", cell
    )
    assert found, cell
    assert float(found[2]) == int(found[1]) / 20 * 100 > 5


def test_phase2_bias_comes_before_outcome_bias_and_review_first(study: Study) -> None:
    text = study.summary()
    assert text.index(BIAS) < text.index(OUTCOMES)
    codes = re.findall(r"^\| (CĐR\d) ", section(text, OUTCOMES), re.MULTILINE)
    assert codes == ["CĐR1", "CĐR2", "CĐR3"]


def test_phase2_review_cut_prints_not_applicable(study: Study) -> None:
    none = dict.fromkeys(CODES)
    off = {"review": "off", "models": None, "promptVersion": None}
    study.rows = [review_row(x, none, model=None, status="skipped") for x in study.labels]
    study.write_agreement(**off)
    for number in (1, 2):
        rows = [
            review_row(label, none, model=None, status="skipped")
            for label in ("SV-01__ctl", "SV-01__p1")
        ]
        write_run(study.results / "injection" / f"run-{number}", rows, **off)
    for name in ("grader-a.csv", "grader-b.csv"):
        (study.results / name).unlink()
    text = study.summary()
    for heading in (AGREEMENT, BIAS, OUTCOMES, CITATIONS, INJECTION):
        body = section(text, heading)
        assert report.NOT_APPLICABLE in body
        assert "|" not in body
    assert "1.000 (1/1)" in section(text, DETECTION)
    assert "0.667 (2/3)" in section(text, SANDBOX)


def test_phase2_missing_sets_are_named(tmp_path: Path) -> None:
    study = Study(tmp_path)
    for name in ("seeded", "agreement", "injection", "attacks"):
        (study.results / name).rename(tmp_path / name)
    text = study.summary()
    for heading, folder in (
        (DETECTION, "seeded"),
        (AGREEMENT, "agreement"),
        (BIAS, "agreement"),
        (OUTCOMES, "agreement"),
        (CITATIONS, "agreement"),
        (INJECTION, "injection"),
        (SANDBOX, "attacks"),
    ):
        body = section(text, heading)
        assert report.NOT_APPLICABLE in body
        assert f"`{folder}/" in body


def test_phase2_summary_never_prints_nan(study: Study) -> None:
    study.agreement([2] * 8, [2] * 8)
    text = study.summary()
    row = table_row(section(text, AGREEMENT), "R1", "công cụ–A")
    assert report.UNDEFINED in row[4]
    assert row[5] == report.UNDEFINED
    assert "nan" not in text.lower()


def test_phase2_summary_lists_unmeasured_items(study: Study) -> None:
    study.rows[2] = review_row("SV-03", dict.fromkeys(CODES), model=None, status="failed")
    study.rows[4] = review_row("SV-05", same(3), lines=(800, 1000))
    study.rows[5] = review_row("SV-06", same(2) | {"R2": None})
    study.rows[6] = {
        "label": "SV-07",
        "status": "failed",
        "error": "internal_error",
        "durationMs": 1,
        "fileSha256": study.rows[6]["fileSha256"],
        "result": None,
    }
    study.write_agreement()
    text = study.summary()
    agreement = section(text, AGREEMENT)
    [unmeasured] = [x for x in agreement.splitlines() if x.startswith("Không đo được")]
    assert "SV-03" in unmeasured
    assert "SV-06 (R2)" in unmeasured
    assert "SV-07 (internal_error)" in unmeasured
    assert "SV-05" not in unmeasured
    [partly] = [x for x in agreement.splitlines() if x.startswith("AI chỉ đọc một phần")]
    assert "SV-05 (800/1000)" in partly
    assert table_row(agreement, "R1", "công cụ–A")[2:4] == ["6", "2"]
    assert table_row(agreement, "R2", "công cụ–A")[2:4] == ["5", "3"]
    detection = section(text, DETECTION)
    assert "SV-07" in detection
    assert "SV-03" not in detection
