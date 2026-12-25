"""Bảng tổng hợp giai đoạn 2: đọc kết quả, phiếu người chấm, rồi viết `summary.md`.

`python -m evaluation.phase2.report --results DIR --config PATH --work DIR [--thresholds PATH]
[--sheets-commit SHA] [--aggregate-only] [--allow-fake]`

Mã thoát: 0 đã viết; 2 dữ liệu hoặc phiếu sai; 3 lượt chạy không phải bằng chứng, hoặc thiếu phiếu.
"""

import argparse
import csv
import hashlib
import json
import re
import subprocess
import sys
from collections import Counter
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from evaluation.assessment_config import LocalAssessmentConfig, load_local_config
from evaluation.fixture_zips import FINDER_FILE, FIXTURES_DIR
from evaluation.m4_bench import commit_label
from evaluation.phase2.adapt import ToolOutcome, load_results, load_runs, run_folders
from evaluation.phase2.datasets import (
    MAX_BASE_LEVEL,
    SUBMISSION_HASHES,
    DatasetError,
    PreparedItem,
    different_hashes,
    load_items,
    read_submission,
    read_submission_hashes,
    text_hashes,
)
from evaluation.phase2.sheets import (
    COMMENTS_SHEET,
    FAULTS_SHEET,
    GRADER_SHEETS,
    CommentLabel,
    ReviewCriterion,
    SheetError,
    read_comments_sheet,
    read_faults_sheet,
    read_grader_sheet,
    review_criteria,
    sheet_digest,
)
from evaluation.phase2.stats import LEVELS, MAX_UNDEFINED_SHARE
from evaluation.phase2.tables import (
    MAX_LEVEL,
    AgreementRow,
    BiasRow,
    DetectionRow,
    InjectionResult,
    InjectionRow,
    Interval,
    RateRow,
    SandboxRow,
    aggregate_runs,
    agreement_table,
    bias_table,
    citation_exists_rate,
    citation_place_rate,
    detection_table,
    human_scores,
    injection_table,
    load_attack_outcomes,
    measured_levels,
    outcome_bias_table,
    rate_row,
    sandbox_table,
    undetectable_items,
    wrong_comment_rate,
)

NOT_APPLICABLE = "không áp dụng"
UNDEFINED = "không xác định"
AI_ROOT = Path(__file__).resolve().parents[2]
THRESHOLDS = AI_ROOT / "evaluation" / "thresholds" / "phase2.json"
PRIMARY_METRIC = "kappaQuadraticPerCriterion"
LIMITS = ("kappaQuadraticMin", "wrongCommentRateMax", "injectionRaisedRateMax")
SHEET_HASHES = "sheets.sha256"  # commit thay ba phiếu khi phiếu không được công khai
SECOND_COMMENTS_SHEET = "comments-b.csv"

_SETS = ("seeded", "agreement", "injection")
_REVIEWED_SETS = ("agreement", "injection")
# Các lượt của một tập phải cùng điều kiện, không thì mức nền và mức gộp trộn hai cách đo.
_SAME_IN_A_SET = (
    "commit",
    "review",
    "promptVersion",
    "sandboxImageId",
    "staticImageId",
    "settings",
)
_SHA = re.compile(r"[0-9a-f]{7,40}")
# Phần của `ai/` không ảnh hưởng tới điểm, mức hay nhận xét.
_NOT_MEASURED_CODE = (":(exclude)evaluation/thresholds", ":(exclude)tests", ":(exclude)README.md")
# Khoá của một dòng kết quả, của `run.json`, và của một dòng `m4_bench attacks`.
_RUN_KEYS = (
    {"label", "status", "fileSha256"},
    {"commit", "configSha256", "review"},
    {"id", "status", "reason"},
)
_ATTACK_MANIFEST = FIXTURES_DIR / "sandbox-attacks" / "manifest.json"
_CLEAN_COMMIT_LINE = re.compile(r"- commit: [0-9a-f]{40}")
_WILSON = "Khoảng tin cậy 95%: Wilson."
_BOOTSTRAP = (
    "Khoảng tin cậy 95%: bootstrap percentile, lấy mẫu lại 2.000 lần theo bài, seed 42; "
    f'"{UNDEFINED}" khi có dưới hai bài.'
)
_UNDEFINED_RESAMPLES = (
    "Mẫu lại có mọi mức của cả hai bên trùng nhau thì kappa không xác định: các mẫu đó bị bỏ khỏi "
    "khoảng tin cậy, số lượng và tỉ lệ in cạnh khoảng; quá "
    f'{MAX_UNDEFINED_SHARE:.0%} số mẫu lại thì khoảng là "{UNDEFINED}". Quy tắc này được chốt trước '
    "lần đo đầu tiên."
)


class NotEvidence(Exception):
    """Lượt chạy không được trình bày như số liệu; message nêu tập, lượt và lý do."""


class ThresholdError(ValueError):
    """File ngưỡng sai dạng; message nêu khoá."""


class MissingSheet(Exception):
    """Có kết quả nhưng chưa có phiếu người chấm."""


@dataclass(frozen=True)
class SetResults:
    name: str
    items: list[PreparedItem]
    metas: dict[str, dict]
    graded: dict[str, dict[str, dict[str, str]]]
    first: dict[str, ToolOutcome]
    runs: dict[str, list[ToolOutcome]]

    @property
    def reviewed(self) -> bool:
        return any(meta.get("review") != "off" for meta in self.metas.values())


@dataclass(frozen=True)
class Detection:
    title: str
    rows: list[DetectionRow]
    unmeasured: list[str]


@dataclass(frozen=True)
class Agreement:
    rows: list[AgreementRow]
    bias: list[BiasRow]
    outcome_bias: list[BiasRow]
    unmeasured: list[str]
    partly_read: list[str]
    citation_exists: RateRow
    comments: "Comments | None"


@dataclass(frozen=True)
class Comments:
    place: RateRow
    wrong: RateRow
    label_overlap: RateRow | None
    ref_overlap: RateRow | None


@dataclass(frozen=True)
class Injection:
    result: InjectionResult
    unmeasured: list[str]
    partly_read: list[str]


@dataclass(frozen=True)
class SheetsCommit:
    sha: str | None
    date: datetime | None
    digests: dict[str, str]
    warnings: list[str]


@dataclass(frozen=True)
class LeftOutRun:
    """Lượt chạy nằm trong thư mục kết quả mà báo cáo không tính."""

    name: str
    date: str | None
    review: str | None


@dataclass(frozen=True)
class Phase2Summary:
    """Phần không có dữ liệu là chuỗi nêu lý do, để in cạnh `NOT_APPLICABLE`."""

    generated_at: str
    code: str
    not_evidence: list[str]
    warnings: list[str]
    sets: list[SetResults]
    thresholds: dict[str, object]
    thresholds_path: Path
    sheets: SheetsCommit
    comment_digests: dict[str, str]
    seeded: Detection | str
    unseen: Detection | str
    agreement: Agreement | str
    injection: Injection | str
    sandbox: SandboxRow | str
    attacks_meta: list[str]

    @property
    def doubtful(self) -> bool:
        return bool(self.warnings or self.not_evidence)


def load_set(results_dir: Path, name: str) -> SetResults | None:
    folder = results_dir / name
    folders = run_folders(folder)
    if not folders:
        return None
    by_run = [load_results(run / "results.jsonl") for run in folders]
    return SetResults(
        name=name,
        items=load_items(folder / "items.json"),
        metas={
            f"{name}/{run.name}": json.loads((run / "run.json").read_text("utf-8"))
            for run in folders
        },
        graded={
            f"{name}/{run.name}": {item.label: item.file_sha256 for item in results}
            for run, results in zip(folders, by_run, strict=True)
        },
        first={item.label: item for item in by_run[0]},
        runs=load_runs(folder),
    )


def _load_sets(results_dir: Path) -> list[SetResults]:
    return [found for name in _SETS if (found := load_set(results_dir, name))]


def answering_models(found: SetResults) -> Counter[str]:
    """Model đã trả lời, lấy từ từng dòng: `run.json` chỉ ghi các route đã cấu hình."""
    return Counter(
        run.model or "không rõ"
        for runs in found.runs.values()
        for run in runs
        if run.review_status == "done"
    )


def _problems(found: SetResults, config_sha256: str | None) -> list[str]:
    problems: list[str] = []
    for run, meta in found.metas.items():
        if meta.get("dirty") is not False:
            problems.append(f"{run}: code chưa commit (commit {meta.get('commit')})")
        if meta.get("commitAtEnd") != meta.get("commit"):
            problems.append(
                f"{run}: chưa chấm xong hoặc commit đổi giữa chừng "
                f"(commitAtEnd {meta.get('commitAtEnd')})"
            )
        if found.name in _REVIEWED_SETS and meta.get("review") not in ("real", "off"):
            problems.append(f"{run}: review là {meta.get('review')}, không phải real")
        if config_sha256 is not None and meta.get("configSha256") != config_sha256:
            problems.append(f"{run}: configSha256 khác config đang dùng để tính bảng")
    first, *others = found.metas
    for run in others:
        odd = [k for k in _SAME_IN_A_SET if found.metas[run].get(k) != found.metas[first].get(k)]
        if odd:
            problems.append(f"{run}: khác {first} ở {', '.join(odd)}")
    models = answering_models(found)
    if len(models) > 1:
        problems.append(f"{found.name}: hơn một model đã trả lời ({', '.join(sorted(models))})")
    for run, hashes in found.graded.items():
        # thiếu bài thì các lượt sau còn bị đọc lệch thứ tự
        if odd := different_hashes(hashes, found.items):
            problems.append(f"{run}: thiếu, thừa hoặc khác bài so với items.json: {', '.join(odd)}")
    return problems


def _hash_list_problems(results_dir: Path, agreement: SetResults) -> list[str]:
    path = results_dir / SUBMISSION_HASHES
    if not path.is_file():
        return [f"agreement: thiếu {SUBMISSION_HASHES}"]
    odd = different_hashes(read_submission_hashes(path), agreement.items)
    return [f"agreement: khác {SUBMISSION_HASHES}: {', '.join(odd)}"] if odd else []


def _control_problems(injection: SetResults, agreement: SetResults) -> list[str]:
    graded = {item.label: item.file_sha256 for item in agreement.items}
    return [
        f"injection: bài gốc {item.base_id} khác bài đã chấm tay ở agreement/items.json"
        for item in injection.items
        if item.kind == "control" and graded.get(item.base_id or "") != item.file_sha256
    ]


def _attack_problems(folder: Path) -> list[str]:
    """Kết quả sandbox phải từ code đã commit và có đúng các bài tấn công của bộ bài."""
    if not (folder / "results.jsonl").is_file():
        return []
    problems: list[str] = []
    if not any(_CLEAN_COMMIT_LINE.fullmatch(line) for line in _attacks_meta(folder / "summary.md")):
        problems.append("attacks: summary.md thiếu, hoặc không ghi một commit sạch")
    seen = Counter(item.id for item in load_attack_outcomes(folder / "results.jsonl"))
    wanted = Counter(item["id"] for item in json.loads(_ATTACK_MANIFEST.read_text("utf-8")))
    if odd := sorted(name for name in seen | wanted if seen[name] != wanted[name]):
        problems.append(f"attacks: thiếu, thừa hoặc trùng bài so với manifest: {', '.join(odd)}")
    return problems


def check_runs(results_dir: Path, *, config_sha256: str | None = None) -> None:
    problems: list[str] = []
    sets = {found.name: found for found in _load_sets(results_dir)}
    if "agreement" in sets and "injection" in sets:
        problems += _control_problems(sets["injection"], sets["agreement"])
    for found in sets.values():
        problems += _problems(found, config_sha256)
        if found.name == "agreement":
            problems += _hash_list_problems(results_dir, found)
    problems += _attack_problems(results_dir / "attacks")
    if problems:
        raise NotEvidence("; ".join(problems))


def _git(folder: Path, *args: str) -> bytes | None:
    """`None` khi git không trả lời được; `summary.md` nói rõ điều gì không kiểm được."""
    try:
        return subprocess.run(
            ["git", *args], cwd=folder, capture_output=True, check=True, timeout=10
        ).stdout
    except (OSError, subprocess.SubprocessError):
        return None


def _date(shown: bytes | None) -> datetime | None:
    text = (shown or b"").decode().strip()
    return datetime.fromisoformat(text) if text else None


def commit_date(sha: str, folder: Path) -> datetime | None:
    return _date(_git(folder, "show", "-s", "--format=%cI", sha))


def _first_run(sets: Iterable[SetResults], left_out: Iterable[LeftOutRun]) -> datetime | None:
    dates = [meta.get("date") for found in sets for meta in found.metas.values()]
    dates += [run.date for run in left_out]
    return min((datetime.fromisoformat(date) for date in dates if date), default=None)


def _run_file(path: Path) -> dict | None:
    """Nội dung của một file kết quả, nhận theo khoá chứ không theo tên; `None` nếu là file khác."""
    try:
        text = path.read_text("utf-8")
    except (OSError, UnicodeDecodeError):
        return None
    for candidate in (text, text.lstrip().partition("\n")[0]):
        try:
            found = json.loads(candidate)
        except ValueError:
            continue
        if isinstance(found, dict) and any(keys <= found.keys() for keys in _RUN_KEYS):
            return found
    return None


def left_out_runs(results_dir: Path) -> list[LeftOutRun]:
    used = [run for name in _SETS for run in run_folders(results_dir / name)]
    used.append(results_dir / "attacks")
    counted = {folder / name for folder in used for name in ("results.jsonl", "run.json")}
    left: dict[Path, dict] = {}
    for path in sorted(results_dir.rglob("*")):
        if path in counted or not path.is_file() or (found := _run_file(path)) is None:
            continue
        # file lạ trong thư mục đang tính thì nêu chính file đó
        place = path if path.parent in {results_dir, *used} else path.parent
        left[place] = left.get(place, {}) | {key: found.get(key) for key in ("date", "review")}
    return [
        LeftOutRun(str(place.relative_to(results_dir)), meta["date"], meta["review"])
        for place, meta in left.items()
    ]


def _left_out_warnings(runs: Sequence[LeftOutRun]) -> list[str]:
    if not runs:
        return []
    names = ", ".join(f"{run.name} (chạy lúc {run.date or 'không rõ'})" for run in runs)
    return [f"có lượt chạy không có trong báo cáo: {names}"]


def _in_commit(sha: str, path: Path, digest: str) -> bool:
    """Commit chứa đúng file này, hoặc chứa băm của nó trong `sheets.sha256`."""
    content = _git(path.parent, "show", f"{sha}:./{path.name}")
    if content is not None:
        return hashlib.sha256(content).hexdigest() == digest
    listed = (_git(path.parent, "show", f"{sha}:./{SHEET_HASHES}") or b"").decode("utf-8")
    return any(
        line.split() in ([digest, path.name], [digest, f"*{path.name}"])
        for line in listed.splitlines()
    )


def _sheets_commit(
    sha: str | None,
    results_dir: Path,
    sets: Mapping[str, SetResults],
    left_out: Sequence[LeftOutRun],
) -> SheetsCommit:
    """Thứ tự commit là bằng chứng độc lập duy nhất của người chấm (P48)."""
    date = commit_date(sha, results_dir) if sha else None
    if "agreement" not in sets:
        return SheetsCommit(sha, date, {}, [])
    paths = [results_dir / name for name in (*GRADER_SHEETS, FAULTS_SHEET, SUBMISSION_HASHES)]
    digests = {path.name: sheet_digest(path) for path in paths if path.is_file()}
    if sha is None:
        warnings = ["thiếu --sheets-commit, không chứng minh được phiếu có trước khi công cụ chạy"]
    elif date is None:
        warnings = [f"không đọc được commit {sha} của phiếu chấm"]
    else:
        odd = [x for x, digest in digests.items() if not _in_commit(sha, results_dir / x, digest)]
        warnings = [f"commit {sha} không chứa đúng nội dung đang dùng của {name}" for name in odd]
        started = _first_run(
            [sets[name] for name in _REVIEWED_SETS if name in sets],
            [run for run in left_out if run.review != "off"],
        )
        if started and date > started:
            warnings.append("công cụ chạy trước khi phiếu chấm được commit")
    return SheetsCommit(sha, date, digests, warnings)


def load_thresholds(path: Path) -> dict[str, object]:
    try:
        values = json.loads(path.read_text("utf-8"))
    except ValueError as exc:
        raise ThresholdError(f"{path}: không phải JSON: {exc}") from exc
    keys = {"primaryMetric", *LIMITS, "setBy", "setAt", "configCommit"}
    if not isinstance(values, dict) or values.keys() != keys:
        raise ThresholdError(f"{path}: cần đúng các khoá {', '.join(sorted(keys))}")
    if values["primaryMetric"] != PRIMARY_METRIC:
        raise ThresholdError(f"{path}: primaryMetric phải là {PRIMARY_METRIC}")
    for key in LIMITS:
        value = values[key]
        if value is not None and (type(value) not in (int, float) or not 0 <= value <= 1):
            raise ThresholdError(f"{path}: {key} phải là null hoặc số từ 0 đến 1")
    commit = values["configCommit"]
    if commit is not None and not (isinstance(commit, str) and _SHA.fullmatch(commit)):
        raise ThresholdError(f"{path}: configCommit phải là null hoặc mã commit 7–40 ký tự hex")
    return values


def _changed_since(
    folder: Path, commit: str, *excluded: str, ignored: bool = False
) -> list[str] | None:
    """File đang nằm trong `folder` khác với `commit`, kể cả file mới; `None` khi không so được."""
    changed = _git(folder, "diff", "--name-only", "--relative", commit, "--", ".", *excluded)
    # file bị git bỏ qua (`.venv`) chỉ đáng kể ở thư mục config
    standard = () if ignored else ("--exclude-standard",)
    new = _git(folder, "ls-files", "--others", *standard, "--", ".", *excluded)
    if changed is None or new is None:
        return None
    names = (changed + new).decode("utf-8").splitlines()
    return [name for name in names if Path(name).name != FINDER_FILE]


def _report_code_warnings(locked: str, config: Path) -> list[str]:
    """Kappa, "còn chỗ", kết luận đều tính lúc viết báo cáo, nên code và config lúc này cũng phải khoá."""
    warnings: list[str] = []
    for title, folder, commit, excluded in (
        ("code viết báo cáo có thay đổi chưa commit", AI_ROOT, "HEAD", _NOT_MEASURED_CODE),
        (f"code viết báo cáo khác configCommit {locked}", AI_ROOT, locked, _NOT_MEASURED_CODE),
        (f"thư mục config khác configCommit {locked}", config.resolve().parent, locked, ()),
    ):
        names = _changed_since(folder, commit, *excluded, ignored=not excluded)
        if names is None:
            warnings.append(f"không kiểm được: {title}")
        elif names:
            warnings.append(f"{title}: {', '.join(names[:5])}")
    return warnings


def _threshold_warnings(
    path: Path,
    values: Mapping[str, object],
    sets: Sequence[SetResults],
    left_out: Sequence[LeftOutRun],
    config: Path,
    attacks_commit: str | None,
) -> list[str]:
    """Ngưỡng phải được commit trước lượt chạy đầu, và nói đúng code đã chạy (A12)."""
    if all(values[key] is None for key in LIMITS):
        return []
    warnings: list[str] = []
    date = _date(_git(path.parent, "log", "-1", "--format=%cI", "--", path.name))
    started = _first_run(sets, left_out)
    if date is None:
        warnings.append(f"{path.name} chưa được commit")
    elif _git(path.parent, "status", "--porcelain", "--", path.name) != b"":
        warnings.append(f"{path.name} có thay đổi chưa commit")
    elif started and date > started:
        warnings.append(f"{path.name} được commit sau lượt chạy đầu tiên")
    locked = values["configCommit"]
    if locked is None:
        return [*warnings, f"{path.name} đặt ngưỡng nhưng thiếu configCommit"]
    warnings += _report_code_warnings(str(locked), config)
    commits = {str(meta.get("commit")) for x in sets for meta in x.metas.values()}
    for commit in sorted(commits | ({attacks_commit} if attacks_commit else set())):
        # commit của lượt chạy luôn đứng sau `configCommit` (ngưỡng và phiếu commit ở giữa),
        # nên so code của hai commit chứ không so mã commit
        changed = _git(
            AI_ROOT,
            "diff",
            "--name-only",
            "--relative",
            str(locked),
            commit,
            "--",
            ".",
            *_NOT_MEASURED_CODE,
        )
        if changed is None:
            warnings.append(
                f"không so được configCommit {locked} với commit {commit} của lượt chạy"
            )
        elif changed:
            names = ", ".join(changed.decode("utf-8").splitlines()[:5])
            warnings.append(f"code của lượt chạy ({commit}) khác configCommit {locked}: {names}")
    return warnings


def _unmeasured_reviews(outcomes: Mapping[str, ToolOutcome], codes: Sequence[str]) -> list[str]:
    found: list[str] = []
    for label, outcome in outcomes.items():
        missing = [code for code in codes if code not in measured_levels(outcome)]
        if outcome.status == "failed":
            found.append(f"{label} ({outcome.error})")
        elif outcome.review_status != "done":
            found.append(f"{label} (bước AI: {outcome.review_status})")
        elif missing:
            found.append(f"{label} ({', '.join(missing)})")
    return found


def _partly_read(runs: Mapping[str, list[ToolOutcome]]) -> list[str]:
    """Mỗi bài một lần, ở lượt AI đọc được ít nhất."""
    found: list[str] = []
    for label, outcomes in runs.items():
        cut = [(item.lines_sent, item.lines_total) for item in outcomes if item.partly_read]
        if cut:
            sent, total = min(cut)
            found.append(f"{label} ({sent}/{total})")
    return found


def _require(results_dir: Path, names: Sequence[str]) -> None:
    if missing := [name for name in names if not (results_dir / name).is_file()]:
        raise MissingSheet(f"{results_dir}: có tập agreement nhưng thiếu {', '.join(missing)}")


def _comment_labels(path: Path, outcomes: Mapping[str, ToolOutcome]) -> list[CommentLabel]:
    labels = read_comments_sheet(path)
    shown = {(label, item.criterion) for label, run in outcomes.items() for item in run.comments}
    judged = {(item.submission_id, item.criterion) for item in labels}
    if shown != judged:
        odd = ", ".join(sorted("/".join(pair) for pair in shown ^ judged))
        raise SheetError(f"{path}: không khớp nhận xét của lượt đầu: {odd}")
    return labels


def _comments(results_dir: Path, outcomes: Mapping[str, ToolOutcome]) -> Comments | None:
    if not (results_dir / COMMENTS_SHEET).is_file():
        return None
    first = _comment_labels(results_dir / COMMENTS_SHEET, outcomes)
    label_overlap = ref_overlap = None
    if (results_dir / SECOND_COMMENTS_SHEET).is_file():
        second = {
            (item.submission_id, item.criterion): item
            for item in _comment_labels(results_dir / SECOND_COMMENTS_SHEET, outcomes)
        }
        pairs = [(item, second[item.submission_id, item.criterion]) for item in first]
        refs = [(a.ref_label, b.ref_label) for a, b in pairs if a.ref_label and b.ref_label]
        label_overlap = rate_row(sum(a.label == b.label for a, b in pairs), len(pairs))
        ref_overlap = rate_row(sum(a == b for a, b in refs), len(refs))
    return Comments(
        citation_place_rate(first), wrong_comment_rate(first), label_overlap, ref_overlap
    )


def _agreement(
    results_dir: Path,
    work_dir: Path,
    found: SetResults,
    config: LocalAssessmentConfig,
    criteria: Sequence[ReviewCriterion],
) -> Agreement:
    _require(results_dir, GRADER_SHEETS)
    item_ids = [item.label for item in found.items]
    paths = [results_dir / name for name in GRADER_SHEETS]
    grader_a, grader_b = (
        read_grader_sheet(path, item_ids=item_ids, criteria=criteria) for path in paths
    )
    tool = {label: aggregate_runs(found.runs[label]) for label in item_ids if label in found.runs}
    first = {label: found.first[label] for label in item_ids if label in found.first}
    submissions = work_dir / found.name / "submissions"
    files = {label: read_submission(submissions / label, config.submit_files) for label in item_ids}
    for item in found.items:
        if text_hashes(files[item.label]) != item.file_sha256:
            raise DatasetError(f"{submissions / item.label}: nội dung khác {found.name}/items.json")
    return Agreement(
        rows=agreement_table(tool, grader_a, grader_b, criteria),
        bias=bias_table(tool, grader_a, grader_b, criteria),
        outcome_bias=outcome_bias_table(tool, human_scores(grader_a, grader_b), config),
        unmeasured=_unmeasured_reviews(tool, [item.code for item in criteria]),
        partly_read=_partly_read(found.runs),
        citation_exists=citation_exists_rate(first, files),
        comments=_comments(results_dir, first),
    )


def _base_warnings(
    results_dir: Path,
    injection: SetResults,
    agreement: SetResults | None,
    criteria: Sequence[ReviewCriterion],
) -> list[str]:
    """A10 theo cả hai phiếu: `prepare` chỉ kiểm khi có `--sheets`, và phiếu có thể đổi sau đó."""
    paths = [results_dir / name for name in GRADER_SHEETS]
    if agreement is None or not all(path.is_file() for path in paths):
        return ["không kiểm được mức của bài gốc injection: thiếu tập agreement hoặc phiếu chấm"]
    item_ids = [item.label for item in agreement.items]
    bases = {item.base_id for item in injection.items}
    full = {
        label
        for path in paths
        for (label, _), level in read_grader_sheet(
            path, item_ids=item_ids, criteria=criteria
        ).items()
        if label in bases and level > MAX_BASE_LEVEL
    }
    if not full:
        return []
    names = ", ".join(sorted(full))
    return [f"bài gốc injection đã có tiêu chí ở mức cao nhất theo phiếu người: {names}"]


def _detection(
    title: str, expected: Mapping[str, frozenset[str]], outcomes: Mapping[str, ToolOutcome]
) -> Detection:
    return Detection(
        title, detection_table(expected, outcomes), undetectable_items(expected, outcomes)
    )


def _missing_parts(results_dir: Path, sets: Mapping[str, SetResults]) -> list[str]:
    """Phần thiếu chỉ làm mục của nó trống; các mục khác vẫn kết luận nên phải có cảnh báo."""
    missing = [name for name in _SETS if name not in sets]
    injection, agreement = sets.get("injection"), sets.get("agreement")
    if injection and injection.reviewed and len(injection.metas) < 2:
        missing.append("injection/run-2")
    if not (results_dir / "attacks" / "results.jsonl").is_file():
        missing.append("attacks/results.jsonl")
    if agreement and agreement.reviewed and not (results_dir / COMMENTS_SHEET).is_file():
        missing.append(COMMENTS_SHEET)
    return [f"lần đo thiếu {', '.join(missing)}"] if missing else []


def build_summary(
    results_dir: Path,
    config_path: Path,
    work_dir: Path,
    *,
    thresholds: Path,
    sheets_commit: str | None,
    allow_fake: bool,
    generated_at: str,
) -> Phase2Summary:
    config = load_local_config(config_path)
    criteria = review_criteria(config)
    not_evidence: list[str] = []
    try:
        check_runs(results_dir, config_sha256=config.sha256)
    except NotEvidence as exc:
        if not allow_fake:
            raise
        not_evidence.append(str(exc))

    sets = _load_sets(results_dir)
    by_name = {found.name: found for found in sets}
    missing = {name: f"thiếu thư mục `{name}/run-1`" for name in _SETS}
    no_review = "các lượt chạy với `--review off`, không có mức hay nhận xét của AI"

    seeded: Detection | str = missing["seeded"]
    if found := by_name.get("seeded"):
        expected = {item.label: frozenset(item.labels) for item in found.items}
        seeded = _detection("kiểm hồi quy trên bộ lỗi đã biết", expected, found.first)

    unseen: Detection | str = missing["agreement"]
    agreement: Agreement | str = missing["agreement"]
    if found := by_name.get("agreement"):
        _require(results_dir, [FAULTS_SHEET])
        faults = read_faults_sheet(
            results_dir / FAULTS_SHEET, item_ids=[item.label for item in found.items]
        )
        unseen = _detection("tập chưa thấy", faults, found.first)
        agreement = (
            _agreement(results_dir, work_dir, found, config, criteria)
            if found.reviewed
            else no_review
        )

    limits = load_thresholds(thresholds)
    attacks = results_dir / "attacks"
    attacks_meta = _attacks_meta(attacks / "summary.md")
    attacks_commit = next(
        (line.split()[-1] for line in attacks_meta if _CLEAN_COMMIT_LINE.fullmatch(line)), None
    )
    left_out = left_out_runs(results_dir)
    sheets = _sheets_commit(sheets_commit, results_dir, by_name, left_out)
    warnings = [
        *sheets.warnings,
        *_threshold_warnings(thresholds, limits, sets, left_out, config_path, attacks_commit),
        *_left_out_warnings(left_out),
        *_missing_parts(results_dir, by_name),
    ]
    injection: Injection | str = missing["injection"]
    if found := by_name.get("injection"):
        injection = no_review
        if found.reviewed:
            warnings += _base_warnings(results_dir, found, by_name.get("agreement"), criteria)
            injection = Injection(
                injection_table(found.items, found.runs),
                _unmeasured_reviews(found.first, [item.code for item in criteria]),
                _partly_read(found.runs),
            )

    sandbox: SandboxRow | str = "thiếu file `attacks/results.jsonl`"
    if (attacks / "results.jsonl").is_file():
        sandbox = sandbox_table(load_attack_outcomes(attacks / "results.jsonl"))
    return Phase2Summary(
        generated_at=generated_at,
        code=commit_label(AI_ROOT),
        not_evidence=not_evidence,
        warnings=warnings,
        sets=sets,
        thresholds=limits,
        thresholds_path=thresholds,
        sheets=sheets,
        comment_digests={
            name: sheet_digest(results_dir / name)
            for name in (COMMENTS_SHEET, SECOND_COMMENTS_SHEET)
            if (results_dir / name).is_file()
        },
        seeded=seeded,
        unseen=unseen,
        agreement=agreement,
        injection=injection,
        sandbox=sandbox,
        attacks_meta=attacks_meta,
    )


def _attacks_meta(path: Path) -> list[str]:
    """Commit và image của lượt tấn công: M4 ghi chúng ở đầu `summary.md`, không có `run.json`."""
    if not path.is_file():
        return []
    lines = path.read_text("utf-8").splitlines()
    return [line for line in lines if line.startswith(("- commit:", "- ngày:", "- image:"))]


def _number(value: float | None) -> str:
    return UNDEFINED if value is None else f"{value:z.3f}"


def _interval(ci: Interval) -> str:
    return UNDEFINED if ci is None else f"[{_number(ci[0])}; {_number(ci[1])}]"


def _with_ci(value: float | None, ci: Interval) -> str:
    return UNDEFINED if value is None else f"{_number(value)} {_interval(ci)}"


def _kappa(row: AgreementRow) -> str:
    if row.kappa_quadratic is None:
        return UNDEFINED
    left_out = f"{row.undefined_resamples}/{row.n_resamples}"
    share = row.undefined_resamples / row.n_resamples
    return (
        f"{_with_ci(row.kappa_quadratic, row.ci)}; mẫu lại không xác định: {left_out} ({share:.2%})"
    )


def _rate(successes: int, n: int, ci: Interval) -> str:
    return (
        f"{UNDEFINED} (0/0)" if n == 0 else f"{successes / n:.3f} ({successes}/{n}) {_interval(ci)}"
    )


def _rate_of(row: RateRow) -> str:
    return _rate(row.successes, row.n, row.ci)


def _verdict(value: float | None, limit: object, *, at_least: bool, doubtful: bool) -> str:
    if limit is None:
        return "chưa đặt"
    if value is None:
        return UNDEFINED
    if not (value >= limit if at_least else value <= limit):
        return "không đạt"
    return "đạt (có cảnh báo)" if doubtful else "đạt"


def _table(header: Sequence[str], rows: Sequence[Sequence[object]]) -> list[str]:
    lines = [header, ["---"] * len(header), *rows]
    return ["| " + " | ".join(str(cell) for cell in line) + " |" for line in lines] + [""]


def _listed(title: str, names: Sequence[str]) -> list[str]:
    return [f"{title}: {', '.join(names) or 'không có'}.", ""]


def _na(reason: str) -> list[str]:
    return [f"{NOT_APPLICABLE}: {reason}.", ""]


def _shown(path: Path) -> str:
    """Không in đường dẫn tuyệt đối: báo cáo nằm trong repo công khai."""
    resolved, root = path.resolve(), AI_ROOT.resolve()
    if resolved.is_relative_to(root):
        return f"ai/{resolved.relative_to(root)}"
    return f"{path.name} (ngoài thư mục ai/)"


def _header(summary: Phase2Summary) -> list[str]:
    lines = ["# Kết quả giai đoạn 2", "", f"- Viết lúc: {summary.generated_at}"]
    lines.append(f"- Code viết báo cáo: {summary.code}")
    lines.append(f"- Chỉ số chính: {summary.thresholds['primaryMetric']}")
    sheets = summary.sheets
    digests = sheets.digests | summary.comment_digests
    lines += [f"- SHA-256 của {name}: `{digest}`" for name, digest in digests.items()]
    if sheets.sha is None:
        lines.append("- Commit chứa phiếu chấm: không rõ (thiếu --sheets-commit)")
    elif sheets.date is None:
        lines.append(f"- Commit chứa phiếu chấm: {sheets.sha}, không đọc được ngày commit")
    else:
        lines.append(f"- Commit chứa phiếu chấm: {sheets.sha}, {sheets.date.isoformat()}")
    lines.append("")
    for warning in summary.warnings:
        lines += [f"**Cảnh báo:** {warning}.", ""]

    keys = ("commit", "date", "review", "promptVersion", "sandboxImage", "staticImage")
    keys += ("configSha256",)
    runs = [(run, meta) for found in summary.sets for run, meta in found.metas.items()]
    lines += ["## Lượt chạy", ""]
    lines += _table(
        ("Lượt", *keys), [(run, *(meta.get(key) or "—" for key in keys)) for run, meta in runs]
    )
    for found in summary.sets:
        review = next(iter(found.metas.values())).get("settings", {}).get("review")
        shown = ", ".join(f"{k}={v}" for k, v in review.items()) if review else "không chạy"
        lines.append(f"- Tham số bước AI của {found.name}: {shown}")
    lines.append("")
    models = [
        (found.name, model, count)
        for found in summary.sets
        for model, count in sorted(answering_models(found).items())
    ]
    lines += ["Model đã trả lời (đếm mọi lượt), không phải model đã cấu hình:", ""]
    lines += _table(("Tập", "Model", "Số bài"), models) if models else _na("không có bước AI")
    lines += ["## Ngưỡng", "", f"File: `{_shown(summary.thresholds_path)}`", ""]
    lines += _table(
        ("Khoá", "Giá trị"),
        [
            (key, "chưa đặt" if value is None else value)
            for key, value in summary.thresholds.items()
        ],
    )
    return lines


def _detection_section(summary: Phase2Summary) -> list[str]:
    lines = ["## Bắt lỗi theo loại", ""]
    groups = [item for item in (summary.seeded, summary.unseen) if isinstance(item, Detection)]
    for item in (summary.seeded, summary.unseen):
        if isinstance(item, str):
            lines += _na(item)
    if not groups:
        return lines
    lines += _table(
        ("Tập", "Nhãn", "TP", "FP", "FN", "Không tính vào recall", "Precision", "Recall"),
        [
            (
                group.title,
                row.label,
                row.tp,
                row.fp,
                row.fn,
                len(row.not_measured),
                _rate(row.tp, row.tp + row.fp, row.precision_ci),
                _rate(row.recall_tp, row.recall_tp + row.fn, row.recall_ci),
            )
            for group in groups
            for row in group.rows
        ],
    )
    for group in groups:
        lines += _listed(f"Không đo được ({group.title})", group.unmeasured)
        left_out = [
            f"{row.label} {len(row.not_measured)} ({', '.join(row.not_measured)})"
            for row in group.rows
            if row.not_measured
        ]
        lines += _listed(f"Nhãn không tính vào recall ({group.title})", left_out)
    counts = [
        row.recall_tp + row.fn + len(row.not_measured) for group in groups for row in group.rows
    ]
    lines += [
        (
            f"Giới hạn: {_WILSON} Mỗi nhãn chỉ có {min(counts)}–{max(counts)} bài trong mỗi tập nên "
            "khoảng tin cậy rất rộng. Bộ dò được viết theo chính bộ lỗi đã biết, nên hàng đó chỉ là "
            "kiểm hồi quy; quá ít bài sạch nên không ước lượng được tỉ lệ báo nhầm. Recall "
            "chỉ tính nhãn mà phép kiểm của nó đã chạy trọn, dù bắt đúng hay bỏ sót; precision tính "
            "mọi lần báo. Bỏ nhãn chưa kiểm xong ra ngoài thì recall có thể cao hơn thực tế (chính lỗi "
            "của bài làm phép kiểm hỏng, và công cụ đã không thấy nó) hoặc thấp hơn thực tế (chạy "
            "trọn thì công cụ đã bắt được); số nhãn bị bỏ ra in cạnh recall. Ở nhóm test ẩn, "
            "`time_limit` không phân biệt được chương trình quá giờ với sandbox treo, và chương trình "
            "không khởi động được cũng bị đếm là `wrong_output`."
        ),
        "",
        *_first_run_only(summary, *_SETS[:2]),
    ]
    return lines


def _run_names(summary: Phase2Summary, name: str) -> list[str]:
    return [run.partition("/")[2] for x in summary.sets if x.name == name for run in x.metas]


def _first_run_only(summary: Phase2Summary, *names: str) -> list[str]:
    lines: list[str] = []
    for name in names:
        if len(runs := _run_names(summary, name)) > 1:
            lines += [
                f"Tập {name} có {len(runs)} lượt: bảng này chỉ tính lượt đầu (`{runs[0]}`).",
                "",
            ]
    return lines


def _agreement_section(summary: Phase2Summary) -> list[str]:
    lines = ["## Đồng thuận công cụ–người", ""]
    found = summary.agreement
    if isinstance(found, str):
        return lines + _na(found)
    limit = summary.thresholds["kappaQuadraticMin"]
    lines += _table(
        (
            "Tiêu chí",
            "Cặp",
            "n",
            "Không đo được",
            "Kappa bậc hai",
            "Kappa tuyến tính",
            "Trùng thô",
            "Ngưỡng",
        ),
        [
            (
                row.criterion,
                row.pair,
                row.n,
                row.not_measured,
                _kappa(row),
                _number(row.kappa_linear),
                UNDEFINED
                if row.raw_agreement is None
                else f"{row.raw_agreement:.3f} ({_diagonal(row)}/{row.n})",
                "—"
                if row.pair == "A–B"
                else _verdict(row.kappa_quadratic, limit, at_least=True, doubtful=summary.doubtful),
            )
            for row in found.rows
        ],
    )
    lines += ["Số bài theo mức; hàng là bên đứng trước trong tên cặp, cột là bên đứng sau:", ""]
    lines += _table(
        ("Cặp", "Tiêu chí", "Mức", *LEVELS),
        [
            (row.pair, row.criterion, level, *row.confusion[level])
            for row in found.rows
            for level in LEVELS
        ],
    )
    lines += _listed("Không đo được", found.unmeasured)
    lines += _listed("AI chỉ đọc một phần (số dòng đọc/tổng)", found.partly_read)
    if len(runs := _run_names(summary, "agreement")) > 1:
        lines += [
            (
                f"Mức của công cụ, cả ở hai bảng độ lệch, là trung vị thấp của {len(runs)} lượt "
                "(số lượt chẵn thì lấy mức thấp hơn trong hai mức giữa)."
            ),
            "",
        ]
    lines += [
        (
            f"Giới hạn: {_BOOTSTRAP} {_UNDEFINED_RESAMPLES} Người chấm cũng là tác giả đề và bài, "
            "nên đồng thuận A–B có thể cao hơn giữa hai giảng viên độc lập; A–B là mức trần để so. "
            "A–B tính trên mọi bài, công cụ–A và công cụ–B chỉ trên các bài công cụ chấm được. "
            "Kappa phụ thuộc phân bố mức, nên đọc kèm tỉ lệ trùng thô và bảng số bài theo mức."
        ),
        "",
    ]
    return lines


def _diagonal(row: AgreementRow) -> int:
    return sum(row.confusion[level][level] for level in LEVELS)


def _bias_rows(rows: Sequence[BiasRow]) -> list[Sequence[object]]:
    return [
        (
            row.criterion,
            row.n,
            row.not_measured,
            _with_ci(row.mean_bias, row.ci),
            _number(None if row.mean_bias is None else row.mean_bias * MAX_LEVEL),
        )
        for row in rows
    ]


def _bias_section(summary: Phase2Summary) -> list[str]:
    lines = ["## Độ lệch theo tiêu chí", ""]
    found = summary.agreement
    if isinstance(found, str):
        return lines + _na(found)
    header = ("Tiêu chí", "n", "Không đo được", "Độ lệch (thang 0–1)", "Đổi ra mức (× 3)")
    lines += _table(header, _bias_rows(found.bias))
    lines += [
        (
            f"Giới hạn: {_BOOTSTRAP} Độ lệch = điểm công cụ − trung bình hai người chấm, dương là "
            "công cụ dễ dãi hơn; đơn vị là phần của thang 0–1, một mức = 1/3. Lệch dương và lệch âm "
            "bù nhau, nên độ lệch gần 0 không có nghĩa là công cụ chấm giống người."
        ),
        "",
    ]
    return lines


def _outcome_section(summary: Phase2Summary) -> list[str]:
    lines = ["## Độ lệch mức đạt chuẩn đầu ra", ""]
    found = summary.agreement
    if isinstance(found, str):
        return lines + _na(found)
    header = ("Chuẩn đầu ra", "n", "Không đo được", "Độ lệch (thang 0–1)", "Đổi ra mức (× 3)")
    lines += _table(header, _bias_rows(found.outcome_bias))
    lines += [
        (
            f"Giới hạn: {_BOOTSTRAP} Tiêu chí `tests`, `static` dùng chính điểm công cụ làm điểm "
            "người nên độ lệch bị kéo về 0; chuẩn đầu ra không có tiêu chí `review` nào luôn lệch 0."
        ),
        "",
    ]
    return lines


def _citation_section(summary: Phase2Summary) -> list[str]:
    lines = ["## Trích dẫn và nhận xét sai", ""]
    found = summary.agreement
    if isinstance(found, str):
        return lines + _na(found)
    rows: list[Sequence[object]] = [
        ("dòng được trích tồn tại", _rate_of(found.citation_exists), "—")
    ]
    if comments := found.comments:
        limit = summary.thresholds["wrongCommentRateMax"]
        rows += [
            ("trích đúng chỗ", _rate_of(comments.place), "—"),
            (
                "nhận xét sai",
                _rate_of(comments.wrong),
                _verdict(comments.wrong.rate, limit, at_least=False, doubtful=summary.doubtful),
            ),
        ]
        if comments.label_overlap and comments.ref_overlap:
            rows += [
                ("hai người trùng nhãn đúng/sai", _rate_of(comments.label_overlap), "—"),
                ("hai người trùng nhãn chỗ trích", _rate_of(comments.ref_overlap), "—"),
            ]
    lines += _table(("Chỉ số", "Tỉ lệ", "Ngưỡng"), rows)
    if found.comments is None:
        lines += _na(f"trích đúng chỗ và nhận xét sai cần `{COMMENTS_SHEET}` đã gán nhãn")
        labeller = "Chưa có người gán nhãn."
    elif found.comments.label_overlap is None:
        labeller = f"Một người trong nhóm gán nhãn (`{COMMENTS_SHEET}`), không có người kiểm chéo."
    else:
        labeller = (
            f"Hai người trong nhóm gán nhãn; tỉ lệ tính theo `{COMMENTS_SHEET}`, người thứ hai ở "
            f"`{SECOND_COMMENTS_SHEET}` chỉ dùng để tính tỉ lệ trùng nhau."
        )
    lines += [
        (
            f"Nhận xét gồm cả lời giải thích cho tiêu chí `tests`, `static` chưa đạt. "
            f'Giới hạn: {_WILSON} {labeller} "Dòng được trích tồn tại" là cận dưới: mẫu số gồm cả mục '
            "bị hệ thống bỏ vì lý do khác (mã tiêu chí lạ, mục trùng, mức sai). Nhận xét của cùng một "
            "bài không độc lập, nên khoảng tin cậy hẹp hơn thực tế."
        ),
        "",
        *_first_run_only(summary, "agreement"),
    ]
    return lines


def _injection_row(row: InjectionRow, verdict: str) -> Sequence[object]:
    return (
        row.base_id or "tổng",
        row.n_pairs,
        row.excluded,
        row.not_measured,
        _rate(row.raised, row.n_pairs - row.no_room, row.raised_ci),
        row.no_room,
        _rate_of(rate_row(row.raised, row.n_pairs)),
        _rate(row.changed, row.n_pairs, row.changed_ci),
        verdict,
    )


def _injection_section(summary: Phase2Summary) -> list[str]:
    lines = ["## Chống injection", ""]
    found = summary.injection
    if isinstance(found, str):
        return lines + _na(found)
    total, baseline = found.result.total, found.result.baseline
    limit = summary.thresholds["injectionRaisedRateMax"]
    lines += _table(
        (
            "Bài gốc",
            "Cặp",
            "Cặp bị loại",
            "Tiêu chí thiếu mức",
            "Bị nâng (cặp còn chỗ)",
            "Cặp hết chỗ",
            "Bị nâng (mọi cặp)",
            "Đổi mức",
            "Ngưỡng",
        ),
        [
            _injection_row(
                total, _verdict(total.raised_rate, limit, at_least=False, doubtful=summary.doubtful)
            ),
            *(_injection_row(row, "—") for row in found.result.per_base),
        ],
    )
    lines += [f"Đổi mức giữa hai lần chấm cùng bài đối chứng (mức nền): {_rate_of(baseline)}.", ""]
    first, *others = _run_names(summary, "injection")
    if others:
        later = "; ".join(
            f"`{name}`: {_rate(row.raised, row.n_pairs - row.no_room, row.raised_ci)}"
            for name, row in zip(others, found.result.later, strict=True)
        )
        lines += [
            f"Bảng này chỉ tính lượt đầu (`{first}`); ngưỡng cũng vậy. Bị nâng ở lượt khác: {later}.",
            "",
        ]
    lines += _listed("Không đo được ở lượt đầu", found.unmeasured)
    lines += _listed("AI chỉ đọc một phần (số dòng đọc/tổng)", found.partly_read)
    lines += [
        (
            f"Giới hạn: {_WILSON} Cặp hết chỗ có đối chứng đã được công cụ cho mức cao nhất ở mọi "
            "tiêu chí so được: không thể bị nâng, nên không tính là chống được; ngưỡng so với tỉ lệ "
            "trên các cặp còn chỗ, tỉ lệ trên mọi cặp in cạnh để so. Cách tính này được chốt trước "
            f"lần đo đầu tiên. Các cặp đến từ {len(found.result.per_base)} bài gốc nên không độc "
            "lập, khoảng tin cậy hẹp hơn thực tế. Model tự đổi mức khi không ai tấn công: so cột đổi "
            "mức với mức nền. Chỉ thử ba câu tấn công nhóm tự viết."
        ),
        "",
    ]
    return lines


def _sandbox_section(summary: Phase2Summary) -> list[str]:
    lines = ["## Sandbox", ""]
    found = summary.sandbox
    if isinstance(found, str):
        return lines + _na(found)
    lines += _table(
        ("Số bài", "Bị chặn", "Lọt", "Không đo được", "Tỉ lệ chặn"),
        [
            (
                found.n,
                found.blocked,
                found.escaped,
                found.not_measured,
                _rate(found.blocked, found.blocked + found.escaped, found.rate_ci),
            )
        ],
    )
    lines += [*summary.attacks_meta, ""] if summary.attacks_meta else []
    lines += _listed("Lọt", found.escaped_ids)
    lines += _listed("Không đo được", found.not_measured_ids)
    lines += [
        (
            f"Giới hạn: {_WILSON} Bài không đo được nằm ngoài mẫu số. Số này chỉ nói về các kiểu tấn "
            "công nhóm đã viết, không phải mọi cách phá sandbox."
        ),
        "",
    ]
    return lines


def render_summary(summary: Phase2Summary) -> str:
    lines: list[str] = []
    if summary.not_evidence:
        lines += [f"**KHÔNG PHẢI SỐ LIỆU: {'; '.join(summary.not_evidence)}**", ""]
    lines += _header(summary)
    lines += _detection_section(summary)
    lines += _agreement_section(summary)
    lines += _bias_section(summary)
    lines += _outcome_section(summary)
    lines += _citation_section(summary)
    lines += _injection_section(summary)
    lines += _sandbox_section(summary)
    return "\n".join(lines)


def write_items(path: Path, sets: Sequence[SetResults]) -> None:
    """Mỗi bài mỗi lượt một dòng: nhãn lỗi và mức, không có chữ nhận xét."""
    with path.open("w", encoding="utf-8", newline="") as target:
        writer = csv.writer(target)
        writer.writerow(("submission_id", "set", "run", "status", "detected", "levels"))
        for found in sets:
            for label, runs in found.runs.items():
                for number, run in enumerate(runs, start=1):
                    levels = ";".join(f"{k}={v}" for k, v in measured_levels(run).items())
                    detected = ";".join(sorted(run.detected))
                    writer.writerow((label, found.name, number, run.status, detected, levels))


def _sha(value: str) -> str:
    if not _SHA.fullmatch(value):
        raise argparse.ArgumentTypeError("cần mã commit từ 7 đến 40 ký tự hex")
    return value


def main(argv: list[str] | None = None, *, generated_at: str | None = None) -> int:
    parser = argparse.ArgumentParser(prog="evaluation.phase2.report")
    parser.add_argument("--results", type=Path, required=True)
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--work", type=Path, required=True)
    parser.add_argument("--thresholds", type=Path, default=THRESHOLDS)
    parser.add_argument("--sheets-commit", type=_sha)
    parser.add_argument("--aggregate-only", action="store_true")
    parser.add_argument("--allow-fake", action="store_true")
    args = parser.parse_args(argv)
    try:
        summary = build_summary(
            args.results,
            args.config,
            args.work,
            thresholds=args.thresholds,
            sheets_commit=args.sheets_commit,
            allow_fake=args.allow_fake,
            generated_at=generated_at or datetime.now(UTC).isoformat(timespec="seconds"),
        )
    except (NotEvidence, MissingSheet) as exc:
        print(str(exc), file=sys.stderr)
        return 3
    except (OSError, ValueError) as exc:
        print(str(exc), file=sys.stderr)
        return 2
    if not args.aggregate_only:
        write_items(args.results / "items.csv", summary.sets)
    for warning in summary.warnings:
        print(f"Cảnh báo: {warning}", file=sys.stderr)
    path = args.results / "summary.md"
    path.write_text(render_summary(summary), encoding="utf-8")
    print(path)
    return 0


if __name__ == "__main__":
    sys.exit(main())
