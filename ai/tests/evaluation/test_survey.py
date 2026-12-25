import csv
import itertools
from pathlib import Path

import pytest

from evaluation.survey import SusSummary, main, render_sus, summarize_sus, sus_score

COLUMNS = [f"Q{number}" for number in range(1, 11)]
BEST = [5, 1] * 5
MIDDLE = [3] * 10
GOOD = [4, 2] * 5


def write_answers(path: Path, *answers: list[object], extra: dict[str, str] | None = None) -> Path:
    extra = extra or {}
    with path.open("w", encoding="utf-8-sig", newline="") as target:
        writer = csv.writer(target)
        writer.writerow([*extra, *COLUMNS])
        writer.writerows([*extra.values(), *row] for row in answers)
    return path


@pytest.mark.parametrize(
    ("answers", "score"),
    [(BEST, 100.0), (MIDDLE, 50.0), (GOOD, 75.0), ([5, 2, 4, 1, 4, 2, 5, 1, 4, 2], 85.0)],
)
def test_phase2_sus_known_scores(answers: list[int], score: float) -> None:
    assert sus_score(answers) == score


@pytest.mark.parametrize("answers", [[3] * 9, [3] * 11, [0] + [3] * 9, [3] * 9 + [6]])
def test_phase2_sus_rejects_bad_answers(answers: list[int]) -> None:
    with pytest.raises(ValueError, match=r"10 câu|1 đến 5"):
        sus_score(answers)


def test_phase2_sus_summary_excludes_invalid_rows(tmp_path: Path) -> None:
    rows = [BEST, MIDDLE, GOOD, [*GOOD[:9], ""]]
    summary = summarize_sus(write_answers(tmp_path / "sus.csv", *rows), COLUMNS)
    assert (summary.n, summary.excluded, summary.mean) == (3, 1, 75.0)
    # Cách thứ hai: đủ 27 mẫu lại của (50, 75, 100), phân vị 2,5 % và 97,5 % là hai đầu.
    means = sorted(sum(s) / 3 for s in itertools.product((50, 75, 100), repeat=3))
    assert summary.ci == (means[0], means[-1])

    bad = [["6", *GOOD[1:]], ["3.5", *GOOD[1:]], ["có", *GOOD[1:]]]
    summary = summarize_sus(write_answers(tmp_path / "bad.csv", *bad), COLUMNS)
    assert summary == SusSummary(n=0, excluded=3, mean=None, ci=None)


def test_phase2_sus_summary_needs_ten_known_columns(tmp_path: Path) -> None:
    path = write_answers(tmp_path / "sus.csv", GOOD)
    with pytest.raises(ValueError, match="Q99"):
        summarize_sus(path, [*COLUMNS[:9], "Q99"])
    for columns in (COLUMNS[:9], [*COLUMNS[:9], "Q1"]):
        with pytest.raises(ValueError, match="10 cột"):
            summarize_sus(path, columns)


def test_phase2_sus_summary_ignores_other_columns(tmp_path: Path) -> None:
    extra = {"email": "sv@example.invalid", "gop_y": "Dùng ổn,\nnhưng hơi chậm"}
    path = write_answers(tmp_path / "sus.csv", *[GOOD, BEST] * 3, extra=extra)
    text = render_sus(summarize_sus(path, COLUMNS))
    assert "87.5" in text
    for private in ("sv@example.invalid", "hơi chậm", "email", "gop_y"):
        assert private not in text


def test_phase2_sus_summary_never_prints_nan() -> None:
    text = render_sus(SusSummary(n=0, excluded=2, mean=None, ci=None))
    assert "quá ít người trả lời để công bố" in text
    assert "nan" not in text.lower()


def test_phase2_sus_cli_writes_only_the_summary(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    extra = {"email": "sv@example.invalid"}
    path = write_answers(tmp_path / "sus.csv", GOOD, [*GOOD[:9], "x"], extra=extra)
    out = tmp_path / "out"
    argv = ["--csv", str(path), "--out", str(out), "--columns"]
    assert main([*argv, ",".join(COLUMNS)]) == 0
    assert [item.name for item in out.iterdir()] == ["summary.md"]
    printed = capsys.readouterr()
    assert "example.invalid" not in printed.out + printed.err + (out / "summary.md").read_text()
    assert main([*argv, "Q1,Q2"]) == 2
    assert "10 cột" in capsys.readouterr().err


def test_phase2_sus_of_a_small_group_is_not_published(tmp_path: Path) -> None:
    def text(count: int) -> str:
        path = write_answers(tmp_path / "sus.csv", *[MIDDLE, GOOD, BEST, GOOD, GOOD][:count])
        return render_sus(summarize_sus(path, COLUMNS))

    for count in (1, 2, 4):
        assert f"| {count} | 0 |" in text(count)
        assert "quá ít người trả lời để công bố" in text(count)
        for score in ("50.0", "75.0", "62.5", "["):
            assert score not in text(count)
    assert "| 5 | 0 | 75.0 | [" in text(5)
    assert "quá ít" not in text(5)


def test_phase2_sus_refuses_cells_that_would_be_lost(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    path = tmp_path / "sus.csv"
    with path.open("w", encoding="utf-8", newline="") as target:
        csv.writer(target).writerows([[*COLUMNS, "Q1"], [*GOOD, 1]])
    with pytest.raises(ValueError, match="Q1"):
        summarize_sus(path, COLUMNS)
    write_answers(path, GOOD, [*GOOD, "sv@example.invalid"])
    argv = ["--csv", str(path), "--columns", ",".join(COLUMNS), "--out", str(tmp_path / "out")]
    assert main(argv) == 2
    error = capsys.readouterr().err
    assert "dòng 3" in error
    assert "example.invalid" not in error
