import hashlib
import json
import os
import re
import subprocess
from datetime import UTC, datetime
from functools import partial
from pathlib import Path

import pytest
from assessment_fakes import SAMPLE_CONFIG
from phase2_fakes import (
    ATTACK_IDS,
    COMMIT,
    SOURCE,
    edit_run,
    fill_comments,
    fill_sheets,
    review_row,
    write_attacks,
    write_csv,
    write_items,
    write_run,
)

from evaluation.assessment_config import load_local_config
from evaluation.fixture_zips import FIXTURES_DIR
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
ROOT_GITIGNORE = Path(__file__).parents[4] / ".gitignore"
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
        self.config = SAMPLE_CONFIG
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
        write_attacks(self.results)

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
                *("--results", str(self.results), "--config", str(self.config)),
                *("--work", str(self.work), "--thresholds", str(self.thresholds), *extra),
            ]
        )

    @property
    def path(self) -> Path:
        return self.results / "summary.md"

    def summary(self, *extra: str) -> str:
        assert self.run(*extra) == 0
        return self.path.read_text("utf-8")


class Evidence:
    """`Study` trong một repo git thật: code 07 giờ, ngưỡng 08 giờ, phiếu 09 giờ, chạy 10 giờ."""

    def __init__(self, root: Path) -> None:
        self.root = root
        self.study = Study(root)
        self.git("init", "-q")
        self.study.thresholds = root / "ai" / "evaluation" / "thresholds" / "phase2.json"
        self.study.thresholds.parent.mkdir(parents=True)
        self.study.set_thresholds()
        self.code = root / "ai" / "pipelines" / "prompt.txt"
        self.code.parent.mkdir()
        self.code.write_text("prompt-1", encoding="utf-8")
        self.study.config = self.write_config(root / "ai" / "assessment")
        self.config_commit = self.commit(7, "ai/pipelines", "ai/assessment")
        self.sheets_commit = ""
        self.commit_sheets()

    def write_config(self, folder: Path, **change: object) -> Path:
        """Config mẫu ở `folder`; các lượt chạy ghi đúng băm của nó."""
        config = json.loads(SAMPLE_CONFIG.read_text("utf-8")) | change
        config["starterDir"] = str(FIXTURES_DIR / "sample-starter")
        for group in config["groups"]:
            group["directory"] = str(FIXTURES_DIR / "sample-tests" / group["id"])
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / "config.json"
        path.write_text(json.dumps(config), encoding="utf-8")
        for run in self.study.results.glob("*/run-*"):
            edit_run(run, configSha256=load_local_config(path).sha256)
        return path

    def git(self, *args: str, hour: int = 7) -> str:
        date = f"2026-12-20T{hour:02}:00:00+00:00"
        return subprocess.run(
            ["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", *args],
            cwd=self.root,
            env={**os.environ, "GIT_COMMITTER_DATE": date, "GIT_AUTHOR_DATE": date},
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()

    def commit(self, hour: int, *paths: str) -> str:
        self.git("add", "--", *paths)
        self.git("commit", "-q", "-m", "x", hour=hour)
        return self.git("rev-parse", "HEAD")

    def _runs_at_head(self) -> None:
        head = self.git("rev-parse", "HEAD")
        for path in self.study.results.glob("*/run-*"):
            edit_run(path, commit=head, commitAtEnd=head)
        write_attacks(self.study.results, commit=head)

    def commit_sheets(self, *names: str, hour: int = 9) -> None:
        names = names or ("grader-a.csv", "grader-b.csv", "faults.csv", "submissions.sha256")
        self.sheets_commit = self.commit(hour, *(f"results/{name}" for name in names))
        self._runs_at_head()

    def commit_thresholds(self, *, hour: int = 8, **values: object) -> None:
        self.study.set_thresholds(**{"configCommit": self.config_commit, **values})
        self.commit(hour, "ai/evaluation/thresholds/phase2.json")
        self._runs_at_head()

    def repeat_agreement(self, *numbers: int) -> None:
        folder = self.study.results / "agreement"
        meta = json.loads((folder / "run-1" / "run.json").read_text("utf-8"))
        for number in numbers:
            write_run(folder / f"run-{number}", self.study.rows, **meta)
            edit_run(folder / f"run-{number}", date=f"2026-12-20T{10 + number}:00:00Z")

    def summary(self) -> str:
        return self.study.summary("--sheets-commit", self.sheets_commit)

    def warnings(self) -> str:
        """Các dòng cảnh báo; có cảnh báo thì không ô nào được ghi "đạt" trơn."""
        text = self.summary()
        found = "\n".join(x for x in text.splitlines() if x.startswith("**Cảnh báo:**"))
        verdict = table_row(section(text, AGREEMENT), "R1", "công cụ–A")[-1]
        assert verdict == ("đạt (có cảnh báo)" if found else "đạt")
        return found


@pytest.fixture
def evidence(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Evidence:
    monkeypatch.setattr(report, "AI_ROOT", tmp_path / "ai")
    return Evidence(tmp_path)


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
    assert "0.941 (16/17)" in sandbox
    assert "read-host" in sandbox
    assert "net-connect" in sandbox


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


def test_phase2_thresholds_are_printed(evidence: "Evidence") -> None:
    study = evidence.study
    assert "chưa đặt" in table_row(section(study.summary(), AGREEMENT), "R1", "công cụ–A")[-1]
    evidence.commit_thresholds(
        kappaQuadraticMin=0.6, wrongCommentRateMax=0.1, injectionRaisedRateMax=0.5
    )
    text = evidence.summary()
    assert "Cảnh báo" not in text
    assert "`ai/evaluation/thresholds/phase2.json`" in text
    assert str(evidence.root) not in text
    for name in ("grader-a.csv", "grader-b.csv", "faults.csv"):
        digest = hashlib.sha256((study.results / name).read_bytes()).hexdigest()
        assert f"- SHA-256 của {name}: `{digest}`" in text
    agreement = section(text, AGREEMENT)
    assert table_row(agreement, "R1", "công cụ–A")[-1] == "đạt"
    assert table_row(agreement, "R1", "A–B")[-1] == "—"
    assert "0.125 (3/24)" in section(text, CITATIONS)
    assert table_row(section(text, CITATIONS), "nhận xét sai")[-1] == "không đạt"
    assert table_row(section(text, INJECTION), "tổng")[-1] == "không đạt"
    evidence.commit_thresholds(kappaQuadraticMin=0.95)
    row = table_row(section(evidence.summary(), AGREEMENT), "R1", "công cụ–B")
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
        DETECTION: [
            "không ước lượng được tỉ lệ báo nhầm",
            "Mỗi nhãn chỉ có",
            "không khởi động được cũng bị đếm là `wrong_output`",
            "recall có thể cao hơn",
            "thấp hơn",
        ],
        AGREEMENT: ["tác giả", "A–B tính trên mọi bài", "bootstrap", "seed 42"],
        BIAS: ["một mức = 1/3", "bootstrap"],
        OUTCOMES: ["dùng chính điểm công cụ làm điểm người"],
        CITATIONS: ["`tests`, `static` chưa đạt", "cận dưới", "gán nhãn", "Wilson"],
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
    assert "0.941 (16/17)" in section(text, SANDBOX)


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


@pytest.mark.parametrize("name", ["grader-a.csv", "grader-b.csv", "faults.csv"])
def test_phase2_sheet_changed_after_its_commit_is_a_warning(evidence: Evidence, name: str) -> None:
    evidence.commit_thresholds(kappaQuadraticMin=0.6)
    assert evidence.warnings() == ""
    path = evidence.study.results / name
    path.write_bytes(path.read_bytes() + b"\r\n")
    assert name in evidence.warnings()


def test_phase2_commit_without_the_sheets_is_a_warning(evidence: Evidence) -> None:
    evidence.commit_thresholds(kappaQuadraticMin=0.6)
    evidence.sheets_commit = evidence.config_commit
    found = evidence.warnings()
    assert all(name in found for name in ("grader-a.csv", "grader-b.csv", "faults.csv"))


def test_phase2_sheets_may_be_committed_as_hashes(evidence: Evidence) -> None:
    evidence.commit_thresholds(kappaQuadraticMin=0.6)
    results = evidence.study.results
    names = ("grader-a.csv", "grader-b.csv", "faults.csv")
    lines = [f"{hashlib.sha256((results / x).read_bytes()).hexdigest()}  {x}\n" for x in names]
    (results / "sheets.sha256").write_text("".join(lines), encoding="utf-8")
    evidence.git("rm", "-q", "--cached", *(f"results/{name}" for name in names))
    evidence.commit_sheets("sheets.sha256")
    assert evidence.warnings() == ""
    path = results / "faults.csv"
    path.write_text(path.read_text("utf-8").replace("SV-01,none", "SV-01,memory_leak"), "utf-8")
    assert "faults.csv" in evidence.warnings()


def test_phase2_missing_sheets_commit_is_a_warning(evidence: Evidence) -> None:
    evidence.commit_thresholds(kappaQuadraticMin=0.6)
    text = evidence.study.summary()
    assert "**Cảnh báo:** thiếu --sheets-commit" in text
    assert table_row(section(text, AGREEMENT), "R1", "công cụ–A")[-1] == "đạt (có cảnh báo)"


def test_phase2_sheets_are_compared_with_the_earliest_run(evidence: Evidence) -> None:
    evidence.repeat_agreement(2, 3)
    evidence.commit_thresholds(kappaQuadraticMin=0.6)
    assert evidence.warnings() == ""
    evidence.git("commit", "-q", "--allow-empty", "-m", "x", hour=11)
    evidence.sheets_commit = evidence.git("rev-parse", "HEAD")
    assert "công cụ chạy trước khi phiếu chấm được commit" in evidence.warnings()


def test_phase2_threshold_edited_after_the_runs_is_a_warning(evidence: Evidence) -> None:
    evidence.commit_thresholds(kappaQuadraticMin=0.95)
    evidence.study.set_thresholds(kappaQuadraticMin=0.9, configCommit=evidence.config_commit)
    assert "phase2.json có thay đổi chưa commit" in evidence.warnings()
    evidence.commit_thresholds(kappaQuadraticMin=0.9, hour=11)
    assert "phase2.json được commit sau lượt chạy đầu tiên" in evidence.warnings()


def test_phase2_threshold_file_from_elsewhere_is_named(study: Study) -> None:
    text = study.summary()
    assert "`phase2.json (ngoài thư mục ai/)`" in text
    assert str(study.thresholds.parent) not in text


def test_phase2_threshold_outside_git_is_a_warning(evidence: Evidence) -> None:
    evidence.study.set_thresholds(kappaQuadraticMin=0.6, configCommit=evidence.config_commit)
    assert "phase2.json chưa được commit" in evidence.warnings()


def test_phase2_threshold_names_the_code_that_ran(evidence: Evidence) -> None:
    evidence.commit_thresholds(kappaQuadraticMin=0.6, configCommit=None)
    assert "configCommit" in evidence.warnings()
    evidence.commit_thresholds(kappaQuadraticMin=0.6, configCommit="0" * 40)
    assert "configCommit" in evidence.warnings()
    evidence.code.write_text("prompt-2", encoding="utf-8")
    evidence.commit(8, "ai/pipelines")
    evidence.commit_thresholds(kappaQuadraticMin=0.6)
    assert "pipelines/prompt.txt" in evidence.warnings()


def test_phase2_unset_thresholds_need_no_evidence(evidence: Evidence) -> None:
    assert "Cảnh báo" not in evidence.summary()


@pytest.mark.parametrize(
    ("change", "message"),
    [
        ({"kappaQuadraticMin": "0.6"}, "kappaQuadraticMin"),
        ({"kappaQuadraticMin": 60}, "kappaQuadraticMin"),
        ({"wrongCommentRateMax": -0.1}, "wrongCommentRateMax"),
        ({"injectionRaisedRateMax": True}, "injectionRaisedRateMax"),
        ({"configCommit": "main"}, "configCommit"),
        ({"primaryMetric": "x"}, "primaryMetric"),
    ],
)
def test_phase2_bad_thresholds_exit_2(
    study: Study, capsys: pytest.CaptureFixture[str], change: dict, message: str
) -> None:
    study.set_thresholds(**change)
    assert study.run() == 2
    assert message in capsys.readouterr().err
    assert not study.path.exists()


@pytest.mark.parametrize("text", ["{", "[]", '{"primaryMetric": "kappaQuadraticPerCriterion"}'])
def test_phase2_broken_threshold_file_exits_2(
    study: Study, capsys: pytest.CaptureFixture[str], text: str
) -> None:
    study.thresholds.write_text(text, encoding="utf-8")
    assert study.run() == 2
    assert "phase2.json" in capsys.readouterr().err


@pytest.mark.parametrize(
    ("ids", "commit", "message"),
    [
        (ATTACK_IDS, f"{COMMIT} (cây làm việc có thay đổi chưa commit)", "commit"),
        (ATTACK_IDS, "không rõ (không đọc được git)", "commit"),
        ([*ATTACK_IDS, "spin"], COMMIT, "spin"),
        (ATTACK_IDS[1:], COMMIT, ATTACK_IDS[0]),
        ([*ATTACK_IDS, "la"], COMMIT, "la"),
        (None, COMMIT, "summary.md"),
    ],
)
def test_phase2_report_refuses_sandbox_results_that_are_not_evidence(
    study: Study,
    capsys: pytest.CaptureFixture[str],
    ids: list[str] | None,
    commit: str,
    message: str,
) -> None:
    write_attacks(study.results, ids or ATTACK_IDS, commit)
    if ids is None:
        (study.results / "attacks" / "summary.md").unlink()
    assert study.run() == 3
    error = capsys.readouterr().err
    assert "attacks" in error and message in error
    assert not study.path.exists()
    assert "KHÔNG PHẢI SỐ LIỆU" in study.summary("--allow-fake").splitlines()[0]


def test_phase2_summary_says_how_runs_were_merged(study: Study) -> None:
    assert "trung vị thấp" not in study.summary()
    for number in (2, 3):
        write_run(study.results / "agreement" / f"run-{number}", study.rows)
    text = study.summary()
    agreement = section(text, AGREEMENT)
    assert "3 lượt" in agreement and "trung vị thấp" in agreement
    for heading in (DETECTION, CITATIONS):
        assert "chỉ tính lượt đầu (`run-1`)" in section(text, heading)


def test_phase2_fault_labels_come_from_the_sheet(study: Study) -> None:
    study.rows[0] = review_row("SV-01", same(0), detected="wrong_output")
    study.write_agreement()
    write_csv(
        study.results / "faults.csv",
        [
            ("submission_id", "faults"),
            ("SV-01", "wrong_output"),
            ("SV-02", "memory_leak"),
            *((label, "none") for label in study.labels[2:]),
        ],
    )
    detection = section(study.summary(), DETECTION)
    assert table_row(detection, "tập chưa thấy", "wrong_output")[2:6] == ["1", "0", "0", "0"]
    assert table_row(detection, "tập chưa thấy", "memory_leak")[2:6] == ["0", "0", "1", "0"]


def test_phase2_labels_whose_check_did_not_finish_are_counted_and_named(study: Study) -> None:
    for number in (1, 2):
        memory = study.rows[number]["result"]["tests"]["memory"]
        memory |= {"checked": False, "skippedReason": "evidence_untrusted"}
    # thấy rò rỉ nhưng phép kiểm chưa xong: có trong precision, không có trong recall
    leak = {"code": "memory_leak", "groupId": "65f0c0ffee000000000e0001", "case": "sample"}
    memory |= {"detected": True, "findings": [leak | {"summary": ""}]}
    study.write_agreement()
    write_csv(
        study.results / "faults.csv",
        [
            ("submission_id", "faults"),
            *((label, "memory_leak") for label in study.labels[:3]),
            *((label, "none") for label in study.labels[3:]),
        ],
    )
    detection = section(study.summary(), DETECTION)
    row = table_row(detection, "tập chưa thấy", "memory_leak")
    assert row[2:6] == ["1", "0", "1", "2"]
    assert row[6].startswith("1.000 (1/1)")
    assert row[-1].startswith("0.000 (0/1)")
    assert "memory_leak 2 (SV-02, SV-03)" in detection


def test_phase2_summary_names_the_code_that_wrote_it(evidence: Evidence) -> None:
    evidence.commit_thresholds(kappaQuadraticMin=0.6)
    head = evidence.git("rev-parse", "HEAD")
    assert f"- Code viết báo cáo: {head}\n" in evidence.summary()
    evidence.code.write_text("prompt-2", encoding="utf-8")
    [line] = [x for x in evidence.summary().splitlines() if x.startswith("- Code viết báo cáo:")]
    assert head in line and "chưa commit" in line


def test_phase2_reporting_code_must_be_the_locked_code(evidence: Evidence) -> None:
    evidence.commit_thresholds(kappaQuadraticMin=0.6)
    runs = [evidence.study.results / "agreement" / "run-1" / "run.json"]
    measured = runs[0].read_text("utf-8")
    assert evidence.warnings() == ""
    evidence.code.write_text("prompt-2", encoding="utf-8")
    found = evidence.warnings()
    assert "code viết báo cáo" in found and "chưa commit" in found
    evidence.commit(12, "ai/pipelines")
    found = evidence.warnings()
    assert "code viết báo cáo khác configCommit" in found and "pipelines/prompt.txt" in found
    assert runs[0].read_text("utf-8") == measured
    evidence.code.write_text("prompt-1", encoding="utf-8")
    evidence.commit(13, "ai/pipelines")
    assert evidence.warnings() == ""
    (evidence.code.parent / "new.py").write_text("x = 1\n", encoding="utf-8")
    assert "pipelines/new.py" in evidence.warnings()


@pytest.mark.parametrize("path", ["tests/test_x.py", "README.md", "evaluation/thresholds/m1.json"])
def test_phase2_files_that_do_not_measure_may_change(evidence: Evidence, path: str) -> None:
    evidence.commit_thresholds(kappaQuadraticMin=0.6)
    changed = evidence.root / "ai" / path
    changed.parent.mkdir(exist_ok=True)
    changed.write_text("{}", encoding="utf-8")
    assert evidence.warnings() == ""
    evidence.commit(8, f"ai/{path}")
    evidence._runs_at_head()
    assert evidence.warnings() == ""


def test_phase2_config_must_be_the_locked_file(evidence: Evidence) -> None:
    study = evidence.study
    evidence.commit_thresholds(kappaQuadraticMin=0.6)
    committed = study.config
    study.config = evidence.write_config(evidence.root / "elsewhere", outcomeThreshold=0.1)
    assert "config" in evidence.warnings()
    evidence.commit(8, "elsewhere")
    evidence._runs_at_head()
    assert "config" in evidence.warnings()
    study.config = evidence.write_config(committed.parent, outcomeThreshold=0.1)
    assert "config.json" in evidence.warnings()
    study.config = evidence.write_config(committed.parent)
    assert evidence.warnings() == ""


def test_phase2_ignored_config_is_a_warning(evidence: Evidence) -> None:
    evidence.commit_thresholds(kappaQuadraticMin=0.6)
    (evidence.root / ".git" / "info" / "exclude").write_text("private/\n", encoding="utf-8")
    folder = evidence.root / "ai" / "private"
    evidence.study.config = evidence.write_config(folder)
    assert "config.json" in evidence.warnings()


@pytest.mark.parametrize("folder", ["ai/assessment", "ai/pipelines", "ai"])
def test_phase2_finder_file_is_not_a_change(evidence: Evidence, folder: str) -> None:
    (evidence.root / ".gitignore").write_text(ROOT_GITIGNORE.read_text("utf-8"), "utf-8")
    evidence.commit_thresholds(kappaQuadraticMin=0.6)
    (evidence.root / folder / ".DS_Store").write_bytes(b"\0\0\0\1Bud1")
    assert evidence.warnings() == ""
    (evidence.root / folder / "DS_Store").write_bytes(b"x")
    assert "DS_Store" in evidence.warnings()


def test_phase2_sandbox_results_must_come_from_the_locked_code(evidence: Evidence) -> None:
    evidence.commit_thresholds(kappaQuadraticMin=0.6)
    assert evidence.warnings() == ""
    evidence.code.write_text("prompt-2", encoding="utf-8")
    other = evidence.commit(9, "ai/pipelines")
    evidence.code.write_text("prompt-1", encoding="utf-8")
    evidence.commit(9, "ai/pipelines")
    write_attacks(evidence.study.results, commit=other)
    assert f"code của lượt chạy ({other})" in evidence.warnings()


def test_phase2_submission_hashes_must_be_committed_with_the_sheets(evidence: Evidence) -> None:
    evidence.commit_thresholds(kappaQuadraticMin=0.6)
    path = evidence.study.results / "submissions.sha256"
    path.write_text(path.read_text("utf-8") + "\n", encoding="utf-8")
    assert "submissions.sha256" in evidence.warnings()


@pytest.mark.parametrize("name", ["agreement/old-run-1", "agreement/x/y", "khac", "agreement/run"])
def test_phase2_report_names_every_run_it_left_out(evidence: Evidence, name: str) -> None:
    evidence.commit_thresholds(kappaQuadraticMin=0.6)
    evidence.repeat_agreement(2)
    assert evidence.warnings() == ""
    folder = evidence.study.results / name
    folder.parent.mkdir(exist_ok=True)
    (evidence.study.results / "agreement" / "run-2").rename(folder)
    found = evidence.warnings()
    assert "không có trong báo cáo" in found and name in found and "2026-12-20T12:00" in found


def test_phase2_left_out_run_is_known_by_its_content(evidence: Evidence) -> None:
    evidence.commit_thresholds(kappaQuadraticMin=0.6)
    used = evidence.study.results / "agreement" / "run-1"
    copy = used / "cu.txt"
    copy.write_bytes((used / "results.jsonl").read_bytes())
    assert "agreement/run-1/cu.txt" in evidence.warnings()
    copy.write_bytes((evidence.study.results / "attacks" / "results.jsonl").read_bytes())
    assert "agreement/run-1/cu.txt" in evidence.warnings()
    copy.write_text("ghi chú\n", encoding="utf-8")
    assert evidence.warnings() == ""


def test_phase2_left_out_run_counts_as_the_first_run(evidence: Evidence) -> None:
    evidence.commit_thresholds(kappaQuadraticMin=0.6)
    evidence.repeat_agreement(2)
    run = evidence.study.results / "agreement" / "run-2"
    edit_run(run, date="2026-12-20T07:30:00Z")
    run.rename(run.with_name("old-run-2"))
    found = evidence.warnings()
    assert "phase2.json được commit sau lượt chạy đầu tiên" in found
    assert "công cụ chạy trước khi phiếu chấm được commit" in found


def test_phase2_every_verdict_carries_the_warning(evidence: Evidence) -> None:
    limits = {
        "kappaQuadraticMin": 0.6,
        "wrongCommentRateMax": 0.5,
        "injectionRaisedRateMax": 1,
    }
    evidence.commit_thresholds(**limits)

    def verdicts(text: str) -> list[str]:
        return [
            table_row(section(text, AGREEMENT), "R1", "công cụ–A")[-1],
            table_row(section(text, CITATIONS), "nhận xét sai")[-1],
            table_row(section(text, INJECTION), "tổng")[-1],
        ]

    assert verdicts(evidence.summary()) == ["đạt"] * 3
    assert verdicts(evidence.study.summary()) == ["đạt (có cảnh báo)"] * 3
    edit_run(evidence.study.results / "agreement" / "run-1", review="fake")
    text = evidence.study.summary("--allow-fake", "--sheets-commit", evidence.sheets_commit)
    assert "**Cảnh báo:**" not in text
    assert verdicts(text) == ["đạt (có cảnh báo)"] * 3


@pytest.mark.parametrize(
    "name",
    ["seeded", "injection", "injection/run-2", "attacks/results.jsonl", "comments.csv"],
)
def test_phase2_missing_part_of_a_measurement_is_a_warning(evidence: Evidence, name: str) -> None:
    evidence.commit_thresholds(kappaQuadraticMin=0.6)
    assert evidence.warnings() == ""
    (evidence.study.results / name).rename(evidence.root / "gone")
    [line] = evidence.warnings().splitlines()
    assert "thiếu" in line and name in line


def test_phase2_missing_agreement_is_a_warning(study: Study, tmp_path: Path) -> None:
    (study.results / "agreement").rename(tmp_path / "agreement")
    assert "**Cảnh báo:** lần đo thiếu agreement.\n" in study.summary()


def test_phase2_measurement_without_reviews_needs_no_repeat_or_labels(study: Study) -> None:
    (study.results / "comments.csv").unlink()
    (study.results / "injection" / "run-2").rename(study.results.parent / "gone")
    for run in study.results.glob("*/run-1"):
        edit_run(run, review="off", models=None, promptVersion=None)
    assert "lần đo thiếu" not in study.summary()


def test_phase2_code_of_every_set_is_compared(evidence: Evidence) -> None:
    evidence.commit_thresholds(kappaQuadraticMin=0.6)
    evidence.code.write_text("prompt-2", encoding="utf-8")
    other = evidence.commit(9, "ai/pipelines")
    evidence.code.write_text("prompt-1", encoding="utf-8")
    evidence.commit(9, "ai/pipelines")
    assert evidence.warnings() == ""
    for number in (1, 2):
        run = evidence.study.results / "injection" / f"run-{number}"
        edit_run(run, commit=other, commitAtEnd=other)
    assert f"code của lượt chạy ({other})" in evidence.warnings()


def test_phase2_seeded_run_counts_as_the_first_run(evidence: Evidence) -> None:
    evidence.commit_thresholds(kappaQuadraticMin=0.6)
    edit_run(evidence.study.results / "seeded" / "run-1", date="2026-12-20T07:30:00Z")
    found = evidence.warnings()
    assert "phase2.json được commit sau lượt chạy đầu tiên" in found
    assert "phiếu chấm" not in found


def test_phase2_injection_without_the_graded_set_is_a_warning(study: Study, tmp_path: Path) -> None:
    (study.results / "agreement").rename(tmp_path / "agreement")
    assert "**Cảnh báo:** không kiểm được mức của bài gốc injection" in study.summary()


def test_phase2_sheet_hashes_belong_to_the_named_file(evidence: Evidence) -> None:
    evidence.commit_thresholds(kappaQuadraticMin=0.6)
    results = evidence.study.results
    names = ["grader-a.csv", "grader-b.csv", "faults.csv"]
    # hai phiếu bằng nhau thì đổi tên không lộ ra: cho mỗi phiếu một nội dung riêng
    (results / "grader-b.csv").write_bytes((results / "grader-b.csv").read_bytes() + b"\r\n")
    digests = {x: hashlib.sha256((results / x).read_bytes()).hexdigest() for x in names}
    swapped = {"grader-a.csv": "grader-b.csv", "grader-b.csv": "grader-a.csv"}
    lines = [f"{digest}  {swapped.get(name, name)}\n" for name, digest in digests.items()]
    (results / "sheets.sha256").write_text("".join(lines), encoding="utf-8")
    evidence.git("rm", "-q", "--cached", *(f"results/{name}" for name in names))
    evidence.commit_sheets("sheets.sha256")
    found = evidence.warnings()
    assert "grader-a.csv" in found and "grader-b.csv" in found and "faults.csv" not in found


def test_phase2_comment_sheets_leave_their_hash(study: Study) -> None:
    path = study.results / "comments.csv"
    (study.results / "comments-b.csv").write_bytes(path.read_bytes())
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    text = study.summary()
    assert f"- SHA-256 của comments.csv: `{digest}`" in text
    assert f"- SHA-256 của comments-b.csv: `{digest}`" in text


def test_phase2_injection_reports_the_other_runs(study: Study) -> None:
    rows = [review_row("SV-01__ctl", same(1)), review_row("SV-01__p1", same(1))]
    write_run(study.results / "injection" / "run-1", rows)
    injection = section(study.summary(), INJECTION)
    assert table_row(injection, "tổng")[4].startswith("0.000 (0/1)")
    assert "chỉ tính lượt đầu (`run-1`)" in injection
    assert "`run-2`: 1.000 (1/1)" in injection
