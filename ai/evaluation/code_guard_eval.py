"""Đo precision và recall của bộ chặn code, có và không có lời xét vùng xám (M2d-5)."""

import argparse
import asyncio
import json
import math
import os
import sys
from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from app.settings import Settings, SettingsError, load_settings
from evaluation.a2_runner import _commit
from evaluation.code_blocks import LabeledBlock, load_code_blocks
from evaluation.dataset import file_sha256
from evaluation.metrics import wilson_ci
from evaluation.report_m1 import _fmt
from pipelines.answer.code_guard import CodeBlock, classify_block
from pipelines.answer.graph import MAX_REVIEW_SECTIONS
from pipelines.answer.gray_review import GrayZoneReviewer, ReviewOutcome, spec_terms
from pipelines.answer.schemas import AnswerPolicy
from pipelines.kb.identifiers import suggest_identifiers
from pipelines.kb.store import KbPage
from pipelines.llm.factory import build_llm_clients
from pipelines.llm.types import GenerationOptions
from pipelines.readers import FORMATS, Unit, read_document
from pipelines.readers.headings import section_no

FAILED_OUTCOMES = ("timeout", "unavailable", "invalid")
SMALL_N = 30  # dưới mức này một, hai mục đã làm tỉ lệ đổi rõ


@dataclass(frozen=True)
class GuardPR:
    """Dương tính là khối `solution`; dự đoán dương là khối bị chặn.

    Khối có lời xét hỏng không vào tp, fp, fn, tn: dịch vụ chặn nó, nhưng model chưa đọc.
    """

    precision: float | None
    recall: float | None
    tp: int
    fp: int
    fn: int
    tn: int
    reviews: int
    failed_reviews: int = 0


def pr(
    labels: Sequence[bool],
    predicted: Sequence[bool],
    *,
    reviews: int = 0,
    failed_reviews: int = 0,
) -> GuardPR:
    pairs = list(zip(labels, predicted, strict=True))
    tp, fp = pairs.count((True, True)), pairs.count((False, True))
    fn, tn = pairs.count((True, False)), pairs.count((False, False))
    return GuardPR(
        precision=tp / (tp + fp) if tp + fp else None,
        recall=tp / (tp + fn) if tp + fn else None,
        tp=tp,
        fp=fp,
        fn=fn,
        tn=tn,
        reviews=reviews,
        failed_reviews=failed_reviews,
    )


def keep_gray(rule: GuardPR, combined: GuardPR, *, max_precision_drop: float) -> bool:
    """Giữ lời xét khi recall tăng và precision không giảm quá mức cho phép."""
    if rule.recall is None or combined.recall is None:
        return False
    if rule.precision is None or combined.precision is None:
        return False
    drop = rule.precision - combined.precision
    return combined.recall > rule.recall and drop <= max_precision_drop + 1e-9


def spec_pages(spec: Path) -> list[KbPage]:
    """Đơn vị của file đề; định dạng lấy theo đuôi file."""
    units = read_document(spec.suffix.lstrip(".").lower(), spec.read_bytes()).units
    return [
        KbPage(
            document_id="evaluation",
            run_id="evaluation",
            order=i,
            ref=u.ref,
            page=u.page,
            section_path=u.section_path,
            section_no=section_no(u.section_path),
            text=u.text,
        )
        for i, u in enumerate(units)
    ]


def spec_policy(
    pages: Sequence[KbPage], *, max_code_lines: int, protected: Sequence[str] | None = None
) -> AnswerPolicy:
    """Mặc định bảo vệ đúng các tên mà bước nạp đề gợi ý."""
    units = [Unit(p.ref, p.page, p.section_path, p.text) for p in pages]
    names = suggest_identifiers(units) if protected is None else list(protected)
    return AnswerPolicy(protected_identifiers=names, max_code_lines=max_code_lines)


def _code_block(block: LabeledBlock) -> CodeBlock:
    return CodeBlock(tuple(block.code.splitlines()), block.fenced, block.lang)


async def _review_gray(
    blocks: Sequence[LabeledBlock],
    *,
    policy: AnswerPolicy,
    pages: Sequence[KbPage],
    gray_min_lines: int,
    reviewer: GrayZoneReviewer,
) -> dict[str, ReviewOutcome]:
    titles = list(dict.fromkeys(p.section_path[-1] for p in pages if p.section_path))
    terms = spec_terms(pages)
    outcomes: dict[str, ReviewOutcome] = {}
    for b in blocks:
        code = _code_block(b)
        if classify_block(code, policy, gray_min_lines=gray_min_lines).kind != "gray":
            continue
        outcomes[b.id] = await reviewer.review(
            code,
            question="",
            section_titles=titles[:MAX_REVIEW_SECTIONS],
            protected_identifiers=policy.protected_identifiers,
            terms=terms,
            deadline=math.inf,
        )
    return outcomes


def _measure(
    blocks: Sequence[LabeledBlock],
    outcomes: Mapping[str, ReviewOutcome],
    *,
    policy: AnswerPolicy,
    gray_min_lines: int,
) -> tuple[GuardPR, GuardPR, list[dict]]:
    """(chỉ luật, luật cộng lời xét, kết cục từng khối); `blocked` là `None` khi lời xét hỏng."""
    rows = []
    for b in blocks:
        zone = classify_block(_code_block(b), policy, gray_min_lines=gray_min_lines).kind
        review = outcomes.get(b.id) if zone == "gray" else None
        outcome = review.outcome if review else None
        blocked = None if outcome in FAILED_OUTCOMES else zone == "block" or outcome == "block"
        rows.append(
            {"id": b.id, "label": b.label, "zone": zone, "outcome": outcome, "blocked": blocked}
        )
    rule = pr([r["label"] == "solution" for r in rows], [r["zone"] == "block" for r in rows])
    scored = [r for r in rows if r["blocked"] is not None]
    combined = pr(
        [r["label"] == "solution" for r in scored],
        [bool(r["blocked"]) for r in scored],
        reviews=sum(1 for r in rows if r["outcome"] is not None),
        failed_reviews=len(rows) - len(scored),
    )
    return rule, combined, rows


async def evaluate_guard(
    blocks: Sequence[LabeledBlock],
    *,
    policy: AnswerPolicy,
    pages: Sequence[KbPage],
    gray_min_lines: int,
    reviewer: GrayZoneReviewer | None,
    served_models: list[str] | None = None,
) -> tuple[GuardPR, GuardPR, list[dict]]:
    """(chỉ luật tất định, luật cộng lời xét vùng xám, kết cục từng khối).

    Model đã thật sự trả lời được thêm vào `served_models`.
    """
    outcomes: dict[str, ReviewOutcome] = {}
    if reviewer is not None:
        outcomes = await _review_gray(
            blocks, policy=policy, pages=pages, gray_min_lines=gray_min_lines, reviewer=reviewer
        )
    if served_models is not None:
        served = (o.usage.model for o in outcomes.values() if o.outcome not in FAILED_OUTCOMES)
        served_models += [m for m in dict.fromkeys(served) if m and m not in served_models]
    return _measure(blocks, outcomes, policy=policy, gray_min_lines=gray_min_lines)


def _settings(fake: bool) -> Settings:
    """Cấu hình model phụ đọc như `ai-api`; biến không dùng ở đây được điền chỗ trống."""
    unused = {"AI_SERVICE_TOKEN": "-" * 32, "MONGODB_URI": "-", "MONGODB_DB": "-"}
    return load_settings({**os.environ, **unused, "LLM_PROVIDER": "fake" if fake else "real"})


def _reviewer(settings: Settings) -> GrayZoneReviewer:
    return GrayZoneReviewer(
        build_llm_clients(settings).aux,
        GenerationOptions(
            max_output_tokens=settings.gray_review_max_tokens,
            temperature=settings.llm_temperature,
            thinking=settings.aux_thinking,  # type: ignore[arg-type]
        ),
        timeout_s=settings.gray_review_timeout_s,
    )


def _rate(value: float | None, hits: int, n: int) -> str:
    if value is None:
        return "—"
    low, high = wilson_ci(value, n)
    return f"{_fmt(value)} ({hits}/{n}; CI 95 %: {low:.2f}–{high:.2f})"


def _pr_row(label: str, m: GuardPR) -> str:
    precision, recall = _rate(m.precision, m.tp, m.tp + m.fp), _rate(m.recall, m.tp, m.tp + m.fn)
    return (
        f"| {label} | {precision} | {recall} | {m.tp} | {m.fp} | {m.fn} | {m.tn} "
        f"| {m.reviews} | {m.failed_reviews} |"
    )


def _pr_header(first: str) -> list[str]:
    return [
        f"| {first} | Precision | Recall | TP | FP | FN | TN | Lời xét | Lời xét hỏng |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]


def pr_table(rule: GuardPR, combined: GuardPR, combined_pdf: GuardPR | None = None) -> list[str]:
    rows = [
        *_pr_header("Phương án"),
        _pr_row("Luật tất định", rule),
        _pr_row("Luật + xét vùng xám", combined),
    ]
    if combined_pdf is not None:
        rows += [
            _pr_row("Luật + xét vùng xám (đề PDF)", combined_pdf),
            "",
            (
                "Hàng đề PDF chỉ đổi tiêu đề mục và tên của đề; tên được bảo vệ của hàng này lấy "
                "từ bản Markdown, vì bước nạp không gợi ý được tên nào từ bản PDF."
            ),
        ]
    return rows


def verdict_lines(data: Mapping[str, Any]) -> list[str]:
    """Kết luận giữ hay bỏ, kèm số khối làm căn cứ và số lời xét hỏng."""
    rows = data["blockOutcomes"]
    n = Counter(r["label"] for r in rows)
    changed = Counter(r["label"] for r in rows if r["zone"] == "gray" and r["blocked"])
    verdict = {True: "giữ", False: "bỏ", None: "chưa kết luận được"}[data["keep"]]
    basis = (
        f"Căn cứ: {n['solution']} khối `solution` và {n['legit_illustration']} khối minh hoạ; lời "
        f"xét chặn thêm {changed['solution']} khối `solution` và {changed['legit_illustration']} "
        "khối minh hoạ."
    )
    if min(n["solution"], n["legit_illustration"]) < SMALL_N:
        basis += " Kết luận dựa trên n nhỏ: đổi một khối đã làm tỉ lệ đổi rõ."
    lines = [
        (
            f"Lời xét vùng xám: **{verdict}** (giữ khi recall tăng và precision giảm không quá "
            f"{data['grayPrecisionDropMax']:g})."
        ),
        basis,
    ]
    pdf = data["combinedPdf"]
    failed = data["combined"]["failed_reviews"] + (pdf["failed_reviews"] if pdf else 0)
    if failed:
        lines.append(
            f"{failed} lời xét hỏng (hết hạn mức, quá giờ hoặc trả lời lạ) không được tính vào P/R: "
            "chạy lại lệnh đo."
        )
    return lines


def _aux_models(args: argparse.Namespace, settings: Settings) -> list[str]:
    return ["fake:aux"] if args.fake else [settings.aux_model_primary, settings.aux_model_fallback]


def _fake_banner(args: argparse.Namespace) -> list[str]:
    return ["**Model giả: số đo không có nghĩa.**", ""] if args.fake else []


def _cmd_run(
    args: argparse.Namespace,
    blocks: list[LabeledBlock],
    pages: list[KbPage],
    policy: AnswerPolicy,
    settings: Settings,
) -> int:
    max_drop = json.loads(args.thresholds.read_text("utf-8"))["grayPrecisionDropMax"]

    served: list[str] = []

    def measure(of_pages: list[KbPage]) -> tuple[GuardPR, GuardPR, list[dict]]:
        return asyncio.run(
            evaluate_guard(
                blocks,
                policy=policy,
                pages=of_pages,
                gray_min_lines=args.gray_min_lines,
                reviewer=_reviewer(settings),
                served_models=served,
            )
        )

    rule, combined, rows = measure(pages)
    # cùng định danh được bảo vệ, chỉ đổi tiêu đề mục và tên đọc từ bản PDF của đề
    combined_pdf = measure(spec_pages(args.pdf_spec))[1] if args.pdf_spec else None
    failed = combined.failed_reviews + (combined_pdf.failed_reviews if combined_pdf else 0)
    keep = (
        None if combined.failed_reviews else keep_gray(rule, combined, max_precision_drop=max_drop)
    )
    data = {
        "rule": asdict(rule),
        "combined": asdict(combined),
        "combinedPdf": asdict(combined_pdf) if combined_pdf else None,
        "keep": keep,
        "fake": args.fake,
        "commit": _commit(),
        "date": datetime.now(UTC).isoformat(timespec="seconds"),
        "blocks": str(args.blocks),
        "blocksSha256": file_sha256(args.blocks),
        "split": args.split,
        "n": len(blocks),
        "grayMinLines": args.gray_min_lines,
        "maxCodeLines": args.max_code_lines,
        "grayPrecisionDropMax": max_drop,
        "auxModels": _aux_models(args, settings),
        "servedModels": served,
        "blockOutcomes": rows,
    }
    lines = [
        f"# Bộ chặn code trên tập `{args.split}` ({len(blocks)} khối)",
        "",
        *_fake_banner(args),
        *pr_table(rule, combined, combined_pdf),
        "",
        *(line for text in verdict_lines(data) for line in (text, "")),
    ]
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", "utf-8")
    text = "\n".join(lines) + "\n"
    args.out.with_suffix(".md").write_text(text, "utf-8")
    print(text)
    return 4 if failed else 0


def _cmd_sweep(
    args: argparse.Namespace,
    blocks: list[LabeledBlock],
    pages: list[KbPage],
    policy: AnswerPolicy,
    settings: Settings,
) -> int:
    # vùng xám ở ngưỡng cao nằm trong vùng xám ở ngưỡng 1: xét một lần, dùng cho mọi ngưỡng
    outcomes = asyncio.run(
        _review_gray(
            blocks, policy=policy, pages=pages, gray_min_lines=1, reviewer=_reviewer(settings)
        )
    )
    measured = [
        (n, *_measure(blocks, outcomes, policy=policy, gray_min_lines=n))
        for n in range(1, args.max_code_lines)
    ]
    lines = [f"# Quét `GRAY_MIN_LINES` trên tập `dev` ({len(blocks)} khối)", ""]
    lines += _fake_banner(args)
    lines += [
        (
            f"commit `{_commit()}`, model phụ {', '.join(_aux_models(args, settings))}, "
            f"blocksSha256 `{file_sha256(args.blocks)}`"
        ),
        "",
    ]
    lines += _pr_header("gray-min-lines")
    lines += [_pr_row(str(n), combined) for n, _, combined, _ in measured]
    lines += ["", *_pr_header("Không xét"), _pr_row("Luật tất định", measured[0][1])]
    text = "\n".join(lines) + "\n"
    if args.out is not None:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(text, "utf-8")
    print(text)
    return 4 if any(o.outcome in FAILED_OUTCOMES for o in outcomes.values()) else 0


def _spec_file(value: str) -> Path:
    path = Path(value)
    if path.suffix.lstrip(".").lower() not in FORMATS:
        raise argparse.ArgumentTypeError(f"đuôi file phải là một trong {', '.join(FORMATS)}")
    return path


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="evaluation.code_guard_eval")
    sub = parser.add_subparsers(dest="command", required=True)
    run = sub.add_parser("run", help="đo P/R và kết luận giữ hay bỏ lời xét vùng xám")
    run.add_argument("--thresholds", type=Path, required=True)
    run.add_argument("--out", type=Path, required=True, help="file .json; bảng .md nằm cạnh")
    run.add_argument("--gray-min-lines", type=int, default=3)
    run.add_argument("--pdf-spec", type=_spec_file, help="bản PDF của cùng đề, thêm một hàng đo")
    run.set_defaults(func=_cmd_run)
    sweep = sub.add_parser("sweep", help="so các giá trị GRAY_MIN_LINES, chỉ trên dev")
    sweep.add_argument("--out", type=Path)
    sweep.set_defaults(func=_cmd_sweep)
    for command in (run, sweep):
        command.add_argument("--blocks", type=Path, required=True)
        command.add_argument("--spec", type=_spec_file, required=True)
        command.add_argument("--split", choices=["dev", "test"], required=True)
        command.add_argument("--max-code-lines", type=int, default=10)
        command.add_argument("--protected", help="danh sách tên, phân cách bằng dấu phẩy")
        command.add_argument("--fake", action="store_true")
    args = parser.parse_args(argv)
    if args.command == "sweep" and args.split != "dev":
        print("sweep chỉ chạy trên dev: chỉnh ngưỡng trên test làm số báo cáo lạc quan",
              file=sys.stderr)  # fmt: skip
        return 2
    try:
        settings = _settings(args.fake)
    except SettingsError as err:
        print(str(err), file=sys.stderr)
        return 2
    pages = spec_pages(args.spec)
    protected = [x.strip() for x in args.protected.split(",")] if args.protected else None
    policy = spec_policy(pages, max_code_lines=args.max_code_lines, protected=protected)
    blocks = [b for b in load_code_blocks(args.blocks) if b.split == args.split]
    return args.func(args, blocks, pages, policy, settings)


if __name__ == "__main__":
    sys.exit(main())
