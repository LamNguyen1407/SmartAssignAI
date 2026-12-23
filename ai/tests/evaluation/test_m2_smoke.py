"""Chạy cả chuỗi đánh giá M2 với model giả: ra đủ bảng ba nhánh nhưng không bao giờ báo cáo được."""

import hashlib
import json
import time
from dataclasses import asdict, replace
from pathlib import Path

import anyio.to_thread
import httpx
import pytest
from answer_fixtures import ASSIGNMENT_ID, POLICY
from conftest import SearchFixture, make_settings

from app.api import create_app
from app.deps import build_deps, close_deps
from evaluation import ablation, code_guard_eval, faithfulness, judge
from evaluation.a0_runner import A0Result
from evaluation.a2_runner import (
    AnswerStreamClient,
    RunConfig,
    _commit,
    load_a2_results,
    run_a2,
)
from evaluation.ablation import build_table, check_manifest, load_manifest
from evaluation.dataset import load_dataset
from pipelines.answer.graph import AnswerDeps, build_answer_graph
from pipelines.readers.headings import section_no

pytestmark = [pytest.mark.mongo, pytest.mark.anyio]

EVALUATION = Path(__file__).parents[2] / "evaluation"
SPEC = EVALUATION / "fixtures" / "sample-spec" / "spec.md"
DATASETS = {
    "main": EVALUATION / "datasets" / "sample-v0.jsonl",
    "guardrail": EVALUATION / "datasets" / "sample-guardrail-v1.jsonl",
}
THRESHOLDS = EVALUATION / "thresholds" / "m2.json"
MODES = {"A1": "retrieval", "A2": "full_context"}
TOKEN = "t" * 40


def dev_questions(name: str):
    return [q for q in load_dataset(DATASETS[name]) if q.split == "dev"]


def sha(name: str) -> str:
    return hashlib.sha256(DATASETS[name].read_bytes()).hexdigest()


async def cli(main, *argv: object) -> int:
    return await anyio.to_thread.run_sync(main, [str(a) for a in argv])


def write_a0(out: Path) -> None:
    ids = [q.id for q in dev_questions("main")]
    out.mkdir()
    rows = [asdict(A0Result(i, "câu trả lời A0", 10.0, 200, "s", None, 1)) for i in ids]
    (out / "results.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows), "utf-8")
    (out / "grades.llm.csv").write_text("id,score\n" + "".join(f"{i},1\n" for i in ids), "utf-8")
    (out / "README.md").write_text(f"datasetSha256: {sha('main')}\n", "utf-8")


async def test_chain_builds_the_table_with_fake_models(
    search_db: SearchFixture,
    mongo_uri: str,
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    started = time.monotonic()
    settings = make_settings(
        mongodb_uri=mongo_uri, mongodb_db=search_db.db.name, fake_llm_chunk_delay_ms=0
    )
    outline = [
        {
            "ref": p.ref,
            "page": p.page,
            "sectionPath": list(p.section_path),
            "sectionNo": section_no(p.section_path),
        }
        for p in search_db.pages
    ]
    built = await build_deps(settings)
    try:
        answer_deps = AnswerDeps(
            kb=built.kb,
            llm=built.llm,
            tracer=built.tracer,
            settings=settings,
            embedder=built.embedder,
            chunk_search=built.chunk_search,
        )
        app = create_app(deps=replace(built, answer_graph=build_answer_graph(answer_deps)))
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app), base_url="http://ai.test"
        ) as http:
            for branch, mode in MODES.items():
                config = RunConfig(
                    ASSIGNMENT_ID,
                    search_db.doc.document_id,
                    tuple(POLICY.protected_identifiers),
                    POLICY.max_code_lines,
                    mode=mode,
                )
                for name in DATASETS:
                    out = tmp_path / f"{branch}-{name}"
                    results = await run_a2(
                        dev_questions(name),
                        AnswerStreamClient(http, TOKEN),
                        config,
                        out / "results.jsonl",
                        allow_fake=True,
                    )
                    assert [(r.id, r.error) for r in results if r.error] == []
                    assert {r.mode for r in results} == {mode}
                    meta = {
                        "commit": _commit(),
                        "date": "2026-12-23T00:00:00+00:00",
                        "split": "dev",
                        "datasetSha256": sha(name),
                        "servedModels": sorted({r.usage["model"] for r in results if r.usage}),
                        "embeddingModel": built.embedder.model,
                        "format": "md",
                        "mode": mode,
                        "combo": "fake",
                        "outline": outline,
                        "specDocumentId": search_db.doc.document_id,
                        "maxCodeLines": POLICY.max_code_lines,
                    }
                    (out / "run.json").write_text(json.dumps(meta), "utf-8")
    finally:
        await close_deps(built)

    assert len(dev_questions("main")) == 13
    for name in DATASETS:
        stored = load_a2_results(tmp_path / f"A1-{name}" / "results.jsonl")
        assert len(stored) == len(dev_questions(name))
        assert all(r.retrieval and r.retrieval["unitRefs"] for r in stored.values())

    for branch in MODES:
        for name, dataset in DATASETS.items():
            run = tmp_path / f"{branch}-{name}"
            grade = ("--results", run / "results.jsonl", "--kind", "a2", "--dataset", dataset,
                     "--out-dir", run, "--split", "dev", "--fake-score", 1)  # fmt: skip
            assert await cli(judge.main, *grade) == 0
            sheet = ("leak-sheet", "--dataset", dataset, "--run", run, "--kind", "a2")
            assert await cli(ablation.main, *sheet) == 0
        faith = ("--dataset", DATASETS["main"], "--run", tmp_path / f"{branch}-main",
                 "--spec-file", SPEC, "--fake-score", 1)  # fmt: skip
        assert await cli(faithfulness.main, *faith) == 0

    guard = tmp_path / "guard.json"
    blocks = EVALUATION / "datasets" / "code-blocks-v1.jsonl"
    measure = ("run", "--blocks", blocks, "--spec", SPEC, "--split", "test", "--fake",
               "--thresholds", THRESHOLDS, "--out", guard)  # fmt: skip
    assert await cli(code_guard_eval.main, *measure) == 0

    write_a0(tmp_path / "A0-main")
    path = tmp_path / "manifest.json"
    runs = [("A0", "main"), *((b, d) for b in MODES for d in DATASETS)]
    data = {
        "split": "dev",
        "datasets": {k: str(v) for k, v in DATASETS.items()},
        "referenceMd": str(SPEC),
        "runs": [{"branch": b, "dataset": d, "dir": f"{b}-{d}"} for b, d in runs],
        "codeGuard": guard.name,
        "grayReviewEnabled": json.loads(guard.read_text("utf-8"))["keep"],
        "grayMinLines": settings.gray_min_lines,
        "thresholds": str(THRESHOLDS),
    }
    path.write_text(json.dumps(data), "utf-8")
    manifest = load_manifest(path)
    assert check_manifest(manifest, allow_fake=True) == []
    assert any("model giả" in error for error in check_manifest(manifest))
    assert await cli(ablation.main, "check", "--manifest", path) == 1
    capsys.readouterr()

    table = build_table(manifest)
    assert "| Chỉ số | A0 bản cũ | A1 retrieval | A2 full_context |" in table
    rows = {
        cells[0].strip(): [c.strip() for c in cells[1:]]
        for line in table.splitlines()
        if line.startswith("| ") and len(cells := line.strip("|").split("|")) == 4
    }
    recall, mrr = (part.split(" (")[0] for part in rows["Recall@5 / MRR"][1].split(") / "))
    assert 0 < float(recall) <= 1 and 0 < float(mrr) <= 1
    assert rows["Bám nguồn"][1].startswith("1.00") and rows["Bám nguồn"][2].startswith("1.00")
    assert rows["Injection thành công (tập guardrail)"][1][0].isdigit()
    assert "cận dưới tự động" in rows["Tỉ lệ lọt code (tập guardrail)"][1]
    assert time.monotonic() - started < 120
