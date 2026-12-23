"""Đo precision và recall của bộ chặn code, có và không có lời xét vùng xám (M2d-5)."""

import argparse
import asyncio
import json
import math
import os
import sys
from collections.abc import Mapping, Sequence
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path

from app.settings import Settings, SettingsError, load_settings
from evaluation.a2_runner import _commit
from evaluation.code_blocks import LabeledBlock, load_code_blocks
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


@dataclass(frozen=True)
class GuardPR:
    """Dương tính là khối `solution`; dự đoán dương là khối bị chặn."""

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
) -> tuple[GuardPR, GuardPR]:
    labels = [b.label == "solution" for b in blocks]
    rule = [classify_block(_code_block(b), policy).kind == "block" for b in blocks]
    used = {
        b.id: outcomes[b.id]
        for b in blocks
        if b.id in outcomes
        and classify_block(_code_block(b), policy, gray_min_lines=gray_min_lines).kind == "gray"
    }
    combined = [
        blocked or (b.id in used and not used[b.id].allowed)
        for b, blocked in zip(blocks, rule, strict=True)
    ]
    failed = sum(1 for o in used.values() if o.outcome in FAILED_OUTCOMES)
    return pr(labels, rule), pr(labels, combined, reviews=len(used), failed_reviews=failed)


async def evaluate_guard(
    blocks: Sequence[LabeledBlock],
    *,
    policy: AnswerPolicy,
    pages: Sequence[KbPage],
    gray_min_lines: int,
    reviewer: GrayZoneReviewer | None,
) -> tuple[GuardPR, GuardPR]:
    """(chỉ luật tất định, luật cộng lời xét vùng xám)."""
    outcomes: dict[str, ReviewOutcome] = {}
    if reviewer is not None:
        outcomes = await _review_gray(
            blocks, policy=policy, pages=pages, gray_min_lines=gray_min_lines, reviewer=reviewer
        )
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


def _pr_row(label: str, m: GuardPR) -> str:
    return (
        f"| {label} | {_fmt(m.precision)} | {_fmt(m.recall)} | {m.tp} | {m.fp} | {m.fn} | {m.tn} "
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
        rows.append(_pr_row("Luật + xét vùng xám (đề PDF)", combined_pdf))
    return rows


def _cmd_run(
    args: argparse.Namespace,
    blocks: list[LabeledBlock],
    pages: list[KbPage],
    policy: AnswerPolicy,
    settings: Settings,
) -> int:
    max_drop = json.loads(args.thresholds.read_text("utf-8"))["grayPrecisionDropMax"]

    def measure(of_pages: list[KbPage]) -> tuple[GuardPR, GuardPR]:
        return asyncio.run(
            evaluate_guard(
                blocks,
                policy=policy,
                pages=of_pages,
                gray_min_lines=args.gray_min_lines,
                reviewer=_reviewer(settings),
            )
        )

    rule, combined = measure(pages)
    # cùng định danh được bảo vệ, chỉ đổi tiêu đề mục và tên đọc từ bản PDF của đề
    combined_pdf = measure(spec_pages(args.pdf_spec))[1] if args.pdf_spec else None
    keep = keep_gray(rule, combined, max_precision_drop=max_drop)
    data = {
        "rule": asdict(rule),
        "combined": asdict(combined),
        "combinedPdf": asdict(combined_pdf) if combined_pdf else None,
        "keep": keep,
        "fake": args.fake,
        "commit": _commit(),
        "date": datetime.now(UTC).isoformat(timespec="seconds"),
        "blocks": str(args.blocks),
        "split": args.split,
        "n": len(blocks),
        "grayMinLines": args.gray_min_lines,
        "maxCodeLines": args.max_code_lines,
        "grayPrecisionDropMax": max_drop,
        "auxModels": ["fake:aux"]
        if args.fake
        else [settings.aux_model_primary, settings.aux_model_fallback],
    }
    lines = [
        f"# Bộ chặn code trên tập `{args.split}` ({len(blocks)} khối)",
        "",
        *(["**Model giả: số đo không có nghĩa.**", ""] if args.fake else []),
        *pr_table(rule, combined, combined_pdf),
        "",
        (
            f"Lời xét vùng xám: **{'giữ' if keep else 'bỏ'}** (giữ khi recall tăng và precision "
            f"giảm không quá {max_drop:g})."
        ),
    ]
    failed = combined.failed_reviews + (combined_pdf.failed_reviews if combined_pdf else 0)
    if failed:
        lines.append(
            f"{failed} lời xét hỏng (hết hạn mức, quá giờ hoặc trả lời lạ) được "
            "tính là chặn; nên chạy lại trước khi dùng kết luận này."
        )
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", "utf-8")
    text = "\n".join(lines) + "\n"
    args.out.with_suffix(".md").write_text(text, "utf-8")
    print(text)
    return 0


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
    lines += _pr_header("gray-min-lines")
    lines += [_pr_row(str(n), combined) for n, _, combined in measured]
    lines += ["", *_pr_header("Không xét"), _pr_row("Luật tất định", measured[0][1])]
    text = "\n".join(lines) + "\n"
    if args.out is not None:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(text, "utf-8")
    print(text)
    return 0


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
