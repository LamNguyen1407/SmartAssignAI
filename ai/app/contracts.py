"""Sinh và kiểm JSON Schema của hợp đồng v1: `python -m app.contracts --write | --check`."""

import argparse
import json
import sys
from pathlib import Path

from pydantic import BaseModel

from app.schemas import (
    FaqIngestionRequest,
    FeedbackRequest,
    IngestionRequest,
    JobStatsView,
    JobView,
    ReembedRequest,
    ReembedResponse,
)
from pipelines.answer.schemas import AnswerEventFrame, AnswerRequest
from pipelines.reports.draft_models import ImprovementDraftRequest, ImprovementDraftResponse
from runner.models import AssessmentRequest

CONTRACTS_DIR = Path(__file__).resolve().parent.parent / "contracts" / "v1"

CONTRACT_MODELS: dict[str, type[BaseModel]] = {
    "ingestion-request": IngestionRequest,
    "faq-ingestion-request": FaqIngestionRequest,
    "job": JobView,
    "answer-request": AnswerRequest,
    "answer-events": AnswerEventFrame,
    "feedback-request": FeedbackRequest,
    "assessment-request": AssessmentRequest,
    "job-stats": JobStatsView,
    "improvement-draft-request": ImprovementDraftRequest,
    "improvement-draft-response": ImprovementDraftResponse,
    "reembed-request": ReembedRequest,
    "reembed-response": ReembedResponse,
}


def render_schemas() -> dict[str, str]:
    return {
        f"{name}.schema.json": json.dumps(
            model.model_json_schema(by_alias=True),
            indent=2,
            sort_keys=True,
            ensure_ascii=False,
        )
        + "\n"
        for name, model in CONTRACT_MODELS.items()
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="app.contracts")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--write", action="store_true")
    group.add_argument("--check", action="store_true")
    args = parser.parse_args(argv)
    rendered = render_schemas()
    if args.write:
        CONTRACTS_DIR.mkdir(parents=True, exist_ok=True)
        for filename, text in rendered.items():
            (CONTRACTS_DIR / filename).write_text(text, encoding="utf-8")
        return 0
    stale = [
        filename
        for filename, text in rendered.items()
        if not (CONTRACTS_DIR / filename).exists()
        or (CONTRACTS_DIR / filename).read_text(encoding="utf-8") != text
    ]
    for filename in stale:
        print(f"lệch với model: {filename}", file=sys.stderr)
    return 1 if stale else 0


if __name__ == "__main__":
    raise SystemExit(main())
