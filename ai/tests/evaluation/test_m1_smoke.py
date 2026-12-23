"""Chạy cả chuỗi đánh giá M1 với model giả: chuỗi chạy được nhưng không bao giờ "đạt"."""

import hashlib
import json
from dataclasses import asdict, replace
from pathlib import Path

import anyio.to_thread
import httpx
import pytest
from answer_fixtures import ASSIGNMENT_ID, DOCUMENT_ID, POLICY, sample_doc, sample_pages
from conftest import make_settings

from app.api import create_app
from app.deps import build_deps, close_deps
from evaluation import acceptance, coverage_report, judge
from evaluation.a0_runner import A0Result
from evaluation.a2_runner import AnswerStreamClient, RunConfig, load_a2_results, run_a2
from evaluation.dataset import load_dataset
from evaluation.metrics import citation_stats
from evaluation.report_m1 import load_run, summarize_a2
from pipelines.answer.graph import AnswerDeps, build_answer_graph
from pipelines.answer.schemas import ANSWER_STATUSES

pytestmark = [pytest.mark.mongo, pytest.mark.anyio]

DATASET = Path(__file__).parents[2] / "evaluation" / "datasets" / "sample-v0.jsonl"
FIXTURES = Path(__file__).parents[2] / "evaluation" / "fixtures" / "sample-spec"
TOKEN = "t" * 40


def write_grades(path: Path, ids: list[str]) -> None:
    path.write_text("id,score\n" + "".join(f"{i},1\n" for i in ids), encoding="utf-8")


async def test_chain_runs_with_fake_models_and_never_passes(
    db, mongo_uri: str, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    settings = make_settings(mongodb_uri=mongo_uri, mongodb_db=db.name, fake_llm_chunk_delay_ms=0)
    built = await build_deps(settings)
    try:
        pages = sample_pages()
        await built.kb.insert_pages(pages)
        assert await built.kb.activate(sample_doc(pages), expected_run_id=None)
        answer_deps = AnswerDeps(
            kb=built.kb,
            llm=built.llm,
            tracer=built.tracer,
            settings=settings,
            embedder=built.embedder,
            chunk_search=built.chunk_search,
        )
        deps = replace(built, answer_graph=build_answer_graph(answer_deps))
        questions = [q for q in load_dataset(DATASET) if q.split == "dev"]
        assert len(questions) == 13
        out_dir = tmp_path / "a2"
        config = RunConfig(
            ASSIGNMENT_ID, DOCUMENT_ID, tuple(POLICY.protected_identifiers), POLICY.max_code_lines
        )
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(create_app(deps=deps)), base_url="http://ai.test"
        ) as http:
            results = await run_a2(
                questions,
                AnswerStreamClient(http, TOKEN),
                config,
                out_dir / "results.jsonl",
                allow_fake=True,
            )
    finally:
        await close_deps(built)

    stored = load_a2_results(out_dir / "results.jsonl")
    assert len(results) == 13 and len(stored) == 13
    assert [r.error for r in results if r.error] == []
    assert all(r.status in ANSWER_STATUSES for r in results)
    sha = hashlib.sha256(DATASET.read_bytes()).hexdigest()
    served = sorted({r.usage["model"] for r in results if r.usage})
    assert served == ["fake-answer"]
    (out_dir / "run.json").write_text(
        json.dumps(
            {
                "split": "dev",
                "datasetSha256": sha,
                "servedModels": served,
                "format": "md",
                "allowFake": True,
            }
        ),
        encoding="utf-8",
    )
    valid, _ = citation_stats(questions, stored, None)
    assert valid is not None and valid > 0

    argv = [
        "--results",
        str(out_dir / "results.jsonl"),
        "--kind",
        "a2",
        "--dataset",
        str(DATASET),
        "--out-dir",
        str(out_dir),
        "--split",
        "dev",
        "--fake-score",
        "1",
    ]
    assert await anyio.to_thread.run_sync(judge.main, argv) == 0
    meta = json.loads((out_dir / "judge.json").read_text("utf-8"))
    assert meta["fakeScore"] == 1 and meta["judgeModelsServed"] == ["fake-judge"]

    summary = summarize_a2(questions, [load_run(out_dir, "dev-fake", "a2")], locator=None)
    for heading in (
        "Độ đúng chung",
        "Trích dẫn và trạng thái",
        "Độ trễ và chi phí",
        "Ma trận status",
    ):
        assert heading in summary

    a0_dir = tmp_path / "a0"
    a0_dir.mkdir()
    (a0_dir / "results.jsonl").write_text(
        "".join(
            json.dumps(asdict(A0Result(q.id, "câu trả lời A0", 10.0, 200, "s", None, 1))) + "\n"
            for q in questions
        ),
        encoding="utf-8",
    )
    write_grades(a0_dir / "grades.llm.csv", [q.id for q in questions])
    (a0_dir / "README.md").write_text(f"datasetSha256: {sha}\n", encoding="utf-8")
    coverage = tmp_path / "coverage.json"
    assert coverage_report.main(["--fixtures", str(FIXTURES), "--out", str(coverage)]) == 0
    thresholds = tmp_path / "m1.json"
    thresholds.write_text(
        json.dumps(
            {
                "split": "dev",
                "citationValidRateMin": 0.1,
                "setFromRun": str(out_dir),
                "correctnessVsA0": "a2_mean_ge_a0_mean",
            }
        ),
        encoding="utf-8",
    )
    capsys.readouterr()
    code = acceptance.main(
        [
            "--thresholds",
            str(thresholds),
            "--dataset",
            str(DATASET),
            "--a0",
            str(a0_dir),
            "--a2",
            str(out_dir),
            "--coverage",
            str(coverage),
        ]
    )
    assert code == 3 and "model giả" in capsys.readouterr().out
