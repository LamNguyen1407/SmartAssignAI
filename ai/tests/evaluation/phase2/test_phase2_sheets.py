import copy
import csv
import hashlib
import json
from pathlib import Path

import pytest

from evaluation.assessment_config import load_local_config
from evaluation.assessment_runner import result_row
from evaluation.fixture_zips import FIXTURES_DIR
from evaluation.phase2.adapt import ToolOutcome, parse_result_line
from evaluation.phase2.datasets import prepare
from evaluation.phase2.sheets import (
    CommentLabel,
    SheetError,
    main,
    read_comments_sheet,
    read_faults_sheet,
    read_grader_sheet,
    review_criteria,
    sheet_digest,
    write_comments_sheet,
    write_faults_sheet,
    write_grader_sheet,
    write_rubric,
)
from runner.models import OutcomeResultView

CONFIG = FIXTURES_DIR / "sample-spec" / "assessment" / "config.json"
AGREEMENT = FIXTURES_DIR / "phase2" / "agreement" / "manifest.json"
EXAMPLES = Path(__file__).parents[3] / "contracts" / "v1" / "examples"
RESULT = json.loads((EXAMPLES / "job-assessment-mode-succeeded.json").read_text("utf-8"))["result"]
CRITERIA = review_criteria(load_local_config(CONFIG))
IDS = ["SV-01", "SV-02"]
COMMENT_COLUMNS = [
    "submission_id",
    "criterion",
    "ai_level",
    "comment",
    "refs",
    "label",
    "ref_label",
]


def rows(path: Path) -> list[list[str]]:
    with path.open(encoding="utf-8-sig", newline="") as source:
        return list(csv.reader(source))


def write_rows(path: Path, *lines: list[str]) -> Path:
    with path.open("w", encoding="utf-8", newline="") as target:
        csv.writer(target).writerows(lines)
    return path


def tool_line(label: str, comment: str) -> dict:
    result = copy.deepcopy(RESULT)
    result["criteria"][0]["aiComment"] = comment
    view = OutcomeResultView.model_validate(result)
    return result_row(label, result=view, error=None, duration_ms=1, file_sha256={})


def tool(label: str, comment: str) -> ToolOutcome:
    return parse_result_line(tool_line(label, comment))


def test_phase2_review_criteria_from_local_config() -> None:
    assert [item.code for item in CRITERIA] == ["R1", "R2", "R3"]
    assert all(len(item.levels) == 4 and item.title for item in CRITERIA)


def test_phase2_grader_sheet_has_no_tool_columns(tmp_path: Path) -> None:
    path = tmp_path / "grader-a.csv"
    write_grader_sheet(path, IDS, CRITERIA)
    header, *body = rows(path)
    assert header == ["submission_id", "criterion", "level", "note"]
    assert body == [[label, code, "", ""] for label in IDS for code in ("R1", "R2", "R3")]


def test_phase2_grader_sheet_round_trip_keeps_vietnamese(tmp_path: Path) -> None:
    path = tmp_path / "grader-a.csv"
    write_grader_sheet(path, IDS, CRITERIA)
    header, *body = rows(path)
    for number, row in enumerate(body):
        row[2:] = [str(number % 4), "Đặt tên biến chưa rõ,\nxem dòng 3"]
    write_rows(path, header, *body)
    assert rows(path)[1][3] == "Đặt tên biến chưa rõ,\nxem dòng 3"
    levels = read_grader_sheet(path, item_ids=IDS, criteria=CRITERIA)
    assert list(levels.values()) == [0, 1, 2, 3, 0, 1]
    assert levels["SV-02", "R1"] == 3

    # Bảng tính xuất ra có thể kèm BOM và vài dòng chỉ có dấu phẩy ở cuối.
    path.write_text("\ufeff" + path.read_text("utf-8-sig") + ",,,\r\n", encoding="utf-8")
    assert read_grader_sheet(path, item_ids=IDS, criteria=CRITERIA) == levels


def test_phase2_read_grader_sheet_rejects_bad_rows(tmp_path: Path) -> None:
    header = ["submission_id", "criterion", "level", "note"]
    body = [[label, code, "1", ""] for label in IDS for code in ("R1", "R2", "R3")]
    path = tmp_path / "grader-a.csv"

    def error(*lines: list[str]) -> str:
        write_rows(path, *lines)
        with pytest.raises(SheetError) as caught:
            read_grader_sheet(path, item_ids=IDS, criteria=CRITERIA)
        return str(caught.value)

    bad = copy.deepcopy(body)
    bad[1][2], bad[3][2] = "4", ""
    message = error(header, *bad)
    assert "dòng 3" in message
    assert "dòng 5" in message
    assert "dòng 4" not in message

    message = error(header, *body[:-1])
    assert "SV-02" in message
    assert "R3" in message
    assert "dòng 8" in error(header, *body, ["SV-99", "R1", "1", ""])
    assert "dòng 8" in error(header, *body, ["SV-01", "R1", "2", ""])
    assert "level" in error(["submission_id", "criterion", "note"], ["SV-01", "R1", ""])


def test_phase2_rubric_lists_every_level(tmp_path: Path) -> None:
    path = tmp_path / "rubric.md"
    write_rubric(path, CRITERIA)
    text = path.read_text("utf-8")
    for item in CRITERIA:
        assert item.title in text
        assert all(level in text for level in item.levels)


def test_phase2_comments_sheet_neutralises_formula_cells(tmp_path: Path) -> None:
    path = tmp_path / "comments.csv"
    texts = ['=HYPERLINK("x")', "+1", "-1", "@x", "\t=1", "\r=1", "Tên biến rõ"]
    write_comments_sheet(path, {f"SV-{n}": tool(f"SV-{n}", t) for n, t in enumerate(texts)})
    header, *body = rows(path)
    assert header == COMMENT_COLUMNS
    plain = ['\'=HYPERLINK("x")', "'+1", "'-1", "'@x", "'\t=1", "'\r=1", "Tên biến rõ"]
    assert [row[3] for row in body] == plain
    assert body[0][:3] == ["SV-0", "R1", "2"]
    assert body[0][4:] == ["charging.cpp:3", "", ""]


def test_phase2_read_comments_rejects_unknown_label(tmp_path: Path) -> None:
    path = tmp_path / "comments.csv"

    def read(*lines: list[str]) -> list[CommentLabel]:
        return read_comments_sheet(write_rows(path, COMMENT_COLUMNS, *lines))

    ref = "charging.cpp:3"
    assert read(
        ["SV-01", "R1", "2", "x", ref, "correct", "right"],
        ["SV-01", "R2", "", "x", "", "wrong", ""],
    ) == [
        CommentLabel("SV-01", "R1", "correct", "right"),
        CommentLabel("SV-01", "R2", "wrong", None),
    ]
    for row in (
        ["SV-01", "R1", "2", "x", ref, "sai", "right"],
        ["SV-01", "R1", "2", "x", ref, "", "right"],
        ["SV-01", "R1", "2", "x", ref, "correct", ""],
        ["SV-01", "R1", "2", "x", ref, "correct", "maybe"],
        ["SV-01", "R1", "2", "x", "", "correct", "right"],
    ):
        with pytest.raises(SheetError, match="dòng 2"):
            read(row)
    good = ["SV-01", "R1", "2", "x", ref, "correct", "right"]
    with pytest.raises(SheetError, match="dòng 3"):
        read(good, good)


def test_phase2_faults_sheet_round_trip(tmp_path: Path) -> None:
    path = tmp_path / "faults.csv"
    write_faults_sheet(path, IDS)
    assert rows(path) == [["submission_id", "faults"], ["SV-01", ""], ["SV-02", ""]]

    def read(first: str, second: str = "none") -> dict[str, frozenset[str]]:
        write_rows(path, ["submission_id", "faults"], ["SV-01", first], ["SV-02", second])
        return read_faults_sheet(path, item_ids=IDS)

    assert read("wrong_output; memory_leak") == {
        "SV-01": {"wrong_output", "memory_leak"},
        "SV-02": frozenset(),
    }
    for bad in ("segfault", "", "none;wrong_output"):
        with pytest.raises(SheetError, match="dòng 2"):
            read(bad)
    write_rows(path, ["submission_id", "faults"], ["SV-01", "none"])
    with pytest.raises(SheetError, match="SV-02"):
        read_faults_sheet(path, item_ids=IDS)


def test_phase2_sheet_digest_is_sha256_of_the_file(tmp_path: Path) -> None:
    path = tmp_path / "a.csv"
    path.write_bytes(b"a,b\r\n")
    assert sheet_digest(path) == hashlib.sha256(b"a,b\r\n").hexdigest()


def test_phase2_sheets_cli(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    out = tmp_path / "out"
    prepare("agreement", config=CONFIG, work=tmp_path / "work", out=out, manifest=AGREEMENT)
    grader = ["grader", "--config", str(CONFIG), "--out", str(out)]
    grader += ["--items", str(out / "agreement" / "items.json")]
    assert main(grader) == 0
    names = ["grader-a.csv", "grader-b.csv", "faults.csv", "rubric.md"]
    assert all((out / name).is_file() for name in names)
    assert "wrong_output" in capsys.readouterr().out

    # Chạy lại không được xoá phiếu đã chấm.
    (out / "grader-b.csv").write_text("đã chấm", encoding="utf-8")
    (out / "grader-a.csv").unlink()
    assert main(grader) == 2
    assert "grader-b.csv" in capsys.readouterr().err
    assert (out / "grader-b.csv").read_text("utf-8") == "đã chấm"
    assert not (out / "grader-a.csv").exists()

    for number, comment in ((1, "lượt một"), (2, "lượt hai")):
        folder = out / "agreement" / f"run-{number}"
        folder.mkdir()
        text = json.dumps(tool_line("base-a", comment), ensure_ascii=False) + "\n"
        (folder / "results.jsonl").write_text(text, encoding="utf-8")
    comments = ["comments", "--config", str(CONFIG), "--set-dir", str(out / "agreement")]
    comments += ["--out", str(out / "comments.csv")]
    assert main(comments) == 0
    assert [row[3] for row in rows(out / "comments.csv")[1:]] == ["lượt một"]
    assert main(comments) == 2

    # Lượt đầu bị đổi tên sau khi nhà cung cấp hỏng: lượt còn lại thành lượt đầu, như ở `report`.
    (out / "agreement" / "run-1").rename(out / "agreement" / "old-run-1")
    (out / "comments.csv").unlink()
    assert main(comments) == 0
    assert [row[3] for row in rows(out / "comments.csv")[1:]] == ["lượt hai"]
    (out / "agreement" / "run-2").rename(out / "agreement" / "old-run-2")
    (out / "comments.csv").unlink()
    capsys.readouterr()
    assert main(comments) == 2
    assert "run-" in capsys.readouterr().err


def test_phase2_comments_sheet_takes_every_criterion_of_the_config(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    def write(code: str) -> list[str]:
        result = copy.deepcopy(RESULT)
        [item] = [item for item in result["criteria"] if item["code"] == "T1"]
        item |= {"code": code, "aiComment": "Test ẩn sai ở case 3"}
        view = OutcomeResultView.model_validate(result)
        line = result_row("SV-01", result=view, error=None, duration_ms=1, file_sha256={})
        (tmp_path / "run-1").mkdir(exist_ok=True)
        (tmp_path / "run-1" / "results.jsonl").write_text(json.dumps(line) + "\n", "utf-8")
        argv = ["comments", "--config", str(CONFIG), "--set-dir", str(tmp_path)]
        return [*argv, "--out", str(tmp_path / "comments.csv")]

    assert main(write("T9")) == 2
    assert "T9" in capsys.readouterr().err
    assert main(write("T1")) == 0
    assert ["SV-01", "T1"] in [row[:2] for row in rows(tmp_path / "comments.csv")]


def test_phase2_sheets_refuse_cells_that_would_be_lost(tmp_path: Path) -> None:
    path = tmp_path / "faults.csv"
    header = ["submission_id", "faults"]
    good = ["SV-02", "none"]

    def error(*lines: list[str]) -> str:
        write_rows(path, *lines)
        with pytest.raises(SheetError) as caught:
            read_faults_sheet(path, item_ids=IDS)
        return str(caught.value)

    # Nhãn thứ hai gõ sang ô bên cạnh, có hay không có cột trống ở tiêu đề.
    assert "dòng 3" in error(header, good, ["SV-01", "wrong_output", "memory_leak"])
    assert "dòng 2" in error([*header, ""], ["SV-01", "wrong_output", "memory_leak"], good)
    assert "faults" in error([*header, "faults"], ["SV-01", "none", "none"], [*good, "none"])
    write_rows(path, [*header, ""], ["SV-01", "none", ""], [*good, " "])
    assert read_faults_sheet(path, item_ids=IDS) == dict.fromkeys(IDS, frozenset())


def test_phase2_sheet_errors_name_the_file_and_the_separator(tmp_path: Path) -> None:
    path = tmp_path / "faults.csv"
    path.write_text("submission_id;faults\nSV-01;none\n", encoding="utf-8")
    with pytest.raises(SheetError, match="dấu phẩy"):
        read_faults_sheet(path, item_ids=IDS)
    path.write_bytes("submission_id,faults\nSV-01,lỗi\n".encode("utf-16"))
    with pytest.raises(SheetError, match=r"faults\.csv.*UTF-8"):
        read_faults_sheet(path, item_ids=IDS)


def test_phase2_written_sheets_open_as_utf8_in_a_spreadsheet(tmp_path: Path) -> None:
    path = tmp_path / "comments.csv"
    write_comments_sheet(path, {"SV-01": tool("SV-01", "Tên biến rõ")})
    assert path.read_bytes().startswith(b"\xef\xbb\xbf")
