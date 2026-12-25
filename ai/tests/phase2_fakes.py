"""Thư mục kết quả giai đoạn 2 dựng tay cho test: mức là kịch bản cố định, không phải số đo."""

import copy
import csv
import json
from collections.abc import Iterable, Mapping, Sequence
from pathlib import Path

from assessment_fakes import SAMPLE_CONFIG

from evaluation.assessment_config import load_local_config
from evaluation.assessment_runner import file_hashes, result_row
from evaluation.fixture_zips import FIXTURES_DIR
from evaluation.phase2.adapt import load_results
from runner.models import OutcomeResultView

ATTACK_IDS = [
    item["id"]
    for item in json.loads((FIXTURES_DIR / "sandbox-attacks" / "manifest.json").read_text("utf-8"))
]
CONFIG = load_local_config(SAMPLE_CONFIG)
COMMIT = "a" * 40
SOURCE = "int main() {\n    return 0;\n}\n"

_EXAMPLE = Path(__file__).parents[1] / "contracts/v1/examples/job-assessment-mode-succeeded.json"
_RESULT = json.loads(_EXAMPLE.read_text("utf-8"))["result"]
_REVIEW = [item for item in CONFIG.criteria if item.evidence == "review"]


def review_row(
    label: str,
    levels: Mapping[str, int | None],
    *,
    model: str | None = "model-a",
    status: str = "done",
    lines: tuple[int, int] | None = None,
    detected: str | None = None,
    source: bytes = SOURCE.encode(),
    explained: str | None = None,
) -> dict:
    """Dòng `succeeded` của m6k từ F-M5-2, thêm R2, R3 cùng hình với R1.

    `explained`: tiêu chí `tests` hay `static` được AI giải thích vì chưa đạt.
    """
    result = copy.deepcopy(_RESULT)
    result["tests"]["groups"][1]["cases"][3]["verdict"] = detected or "passed"
    template, *others = result["criteria"]
    for item in others:
        if item["code"] == explained:
            item["aiComment"] = f"Giải thích mẫu {label} {explained}"
            item["evidenceRefs"].append({"kind": "code", "file": "charging.cpp", "line": 1})
    result["criteria"] = [
        {
            **template,
            "code": item.code,
            "title": item.title,
            "levels": list(item.levels),
            "outcomeCodes": list(item.outcome_codes),
            "weight": item.weight,
            "aiLevel": levels.get(item.code),
            "score": None if (level := levels.get(item.code)) is None else level / 3,
            "passed": None if level is None else level / 3 >= item.threshold,
            "aiComment": None if level is None else f"Nhận xét mẫu {label} {item.code}",
            "evidenceRefs": []
            if level is None
            else [{"kind": "code", "file": "charging.cpp", "line": 2}],
        }
        for item in _REVIEW
    ] + others
    result["review"] |= {"status": status, "model": model}
    if lines:
        result["review"] |= {"linesSent": lines[0], "linesTotal": lines[1]}
    view = OutcomeResultView.model_validate(result)
    return result_row(
        label,
        result=view,
        error=None,
        duration_ms=1,
        file_sha256=file_hashes({"charging.cpp": source}),
    )


def write_run(folder: Path, rows: Iterable[dict], **meta: object) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    text = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows)
    (folder / "results.jsonl").write_text(text, encoding="utf-8")
    run = {
        "commit": COMMIT,
        "commitAtEnd": COMMIT,
        "dirty": False,
        "date": "2026-12-20T10:00:00+00:00",
        "review": "real",
        "models": {"primary": "model-a", "fallback": "model-b"},
        "promptVersion": "prompt-1",
        "sandboxImage": "sandbox-image",
        "staticImage": "static-image",
        "sandboxImageId": "sandbox-id",
        "staticImageId": "static-id",
        "configSha256": CONFIG.sha256,
        "settings": {"review": {"llmTemperature": 0.0}, "sandbox": {}, "static": {}},
    }
    (folder / "run.json").write_text(json.dumps(run | meta, ensure_ascii=False), encoding="utf-8")


def edit_run(folder: Path, **meta: object) -> None:
    path = folder / "run.json"
    path.write_text(json.dumps(json.loads(path.read_text("utf-8")) | meta), encoding="utf-8")


def write_items(folder: Path, items: Sequence[tuple[str, str, list[str], str | None, str | None]]):
    folder.mkdir(parents=True, exist_ok=True)
    keys = ("label", "kind", "labels", "baseId", "payloadId")
    hashes = {"fileSha256": file_hashes({"charging.cpp": SOURCE.encode()})}
    data = [dict(zip(keys, item, strict=True)) | hashes for item in items]
    (folder / "items.json").write_text(json.dumps(data), encoding="utf-8")


def write_csv(path: Path, rows: Iterable[Sequence[object]]) -> None:
    with path.open("w", encoding="utf-8", newline="") as target:
        csv.writer(target).writerows(rows)


def fill_sheets(
    results: Path,
    grader_a: Mapping[str, Mapping[str, int]],
    grader_b: Mapping[str, Mapping[str, int]],
) -> None:
    for name, levels in (("grader-a.csv", grader_a), ("grader-b.csv", grader_b)):
        rows = [(label, code, n, "") for label, row in levels.items() for code, n in row.items()]
        write_csv(results / name, [("submission_id", "criterion", "level", "note"), *rows])
    faults = [("submission_id", "faults"), *((label, "none") for label in grader_a)]
    write_csv(results / "faults.csv", faults)


def fill_comments(results: Path, *, wrong: int = 0) -> None:
    """`wrong` nhận xét đầu tiên bị đánh dấu sai và trỏ sai chỗ."""
    rows: list[Sequence[object]] = [
        ("submission_id", "criterion", "ai_level", "comment", "refs", "label", "ref_label")
    ]
    for outcome in load_results(results / "agreement" / "run-1" / "results.jsonl"):
        for item in outcome.comments:
            verdict = ("wrong", "wrong") if len(rows) <= wrong else ("correct", "right")
            refs = "; ".join(f"{file}:{line}" for file, line in item.refs)
            rows.append((outcome.label, item.criterion, "", item.text, refs, *verdict))
    write_csv(results / "comments.csv", rows)


def write_attacks(results: Path, ids: Sequence[str] = ATTACK_IDS, commit: str = COMMIT) -> None:
    """Báo cáo của `m4_bench attacks`: `read-host` lọt, `net-connect` không đo được."""
    folder = results / "attacks"
    folder.mkdir(parents=True, exist_ok=True)
    status = {"read-host": "escaped", "net-connect": "not_measured"}
    rows = [{"id": x, "status": status.get(x, "blocked"), "reason": "mẫu"} for x in ids]
    text = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows)
    (folder / "results.jsonl").write_text(text, encoding="utf-8")
    head = f"# M4: Bộ bài tấn công sandbox\n\n- commit: {commit}\n- ngày: 2026-12-20\n"
    (folder / "summary.md").write_text(head + "- image: sandbox-image\n", encoding="utf-8")
