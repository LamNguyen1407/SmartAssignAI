import dataclasses

import anyio
import httpx
import pytest
from conftest import BASE_ENV, make_settings

from app import reembed as cli
from app.api import create_app
from app.deps import Deps, build_deps, close_deps
from app.routes import documents
from pipelines.kb.store import KbChunk, KbDocument
from pipelines.llm.embedding import FakeEmbedder
from pipelines.llm.errors import ProviderError

pytestmark = [pytest.mark.mongo, pytest.mark.anyio]

HEADERS = {"Authorization": f"Bearer {'t' * 40}", "X-Request-Id": "req-12345678"}
DOC, OTHER, FAQ = (f"665f0000000000000000010{n}" for n in (1, 2, 3))
ASSIGNMENT, COURSE = "665f00000000000000000201", "665f00000000000000000301"
SECRET = "chu cua de"


class DownEmbedder(FakeEmbedder):
    async def embed(self, texts):
        raise ProviderError("gemini", "server_error", retryable=True, status=503)


def client_for(deps: Deps, headers: dict[str, str] = HEADERS) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(create_app(deps=deps)), base_url="http://t", headers=headers
    )


async def add_document(
    deps: Deps, document_id: str, *, kind: str = "spec", recipe: int = 1
) -> None:
    document = KbDocument(document_id, ASSIGNMENT, COURSE, 1, "md", "r1", 10, 3, kind)
    assert await deps.kb.activate(document, expected_run_id=None)
    await deps.kb.insert_chunks(
        [
            KbChunk(
                document_id=document_id,
                assignment_id=ASSIGNMENT,
                course_id=COURSE,
                kind=kind,
                version=1,
                ref=f"s{i}",
                page=None,
                section_path=(),
                section_no=None,
                text=SECRET,
                context_note="n",
                embedding=[0.1],
                embedding_model="fake-embedding",
                embedding_recipe=recipe,
                run_id="r1",
            )
            for i in range(3)
        ]
    )


@pytest.fixture
async def deps(db, mongo_uri):
    built = await build_deps(
        make_settings(mongodb_uri=mongo_uri, mongodb_db=db.name), create_indexes=False
    )
    yield built
    await close_deps(built)


async def test_dry_run_then_reembed_in_steps(deps: Deps) -> None:
    await add_document(deps, DOC)
    async with client_for(deps) as c:
        url = f"/v1/documents/{DOC}/reembed"
        counted = await c.post(url, json={"dryRun": True})
        first = await c.post(url, json={"dryRun": False, "limit": 2})
        last = await c.post(url, json={"dryRun": False})
    assert counted.status_code == first.status_code == last.status_code == 200
    assert counted.json() == {"chunks": 3, "stale": 3, "updated": 0, "remaining": 3}
    assert first.json() == {"chunks": 3, "stale": 3, "updated": 2, "remaining": 1}
    assert last.json() == {"chunks": 3, "stale": 1, "updated": 1, "remaining": 0}


@pytest.mark.parametrize("document_id", [OTHER, "khong-phai-id"])
async def test_unknown_document_is_404(deps: Deps, document_id: str) -> None:
    async with client_for(deps) as c:
        r = await c.post(f"/v1/documents/{document_id}/reembed", json={"dryRun": True})
    assert r.status_code == 404 and r.json()["code"] == "document_not_found"


async def test_provider_error_is_503(deps: Deps) -> None:
    await add_document(deps, DOC)
    broken = dataclasses.replace(deps, embedder=DownEmbedder())
    async with client_for(broken) as c:
        r = await c.post(f"/v1/documents/{DOC}/reembed", json={"dryRun": False})
    assert r.status_code == 503 and r.json()["code"] == "provider_unavailable"


async def test_route_answers_before_the_caller_gives_up(
    deps: Deps, monkeypatch: pytest.MonkeyPatch
) -> None:
    class SlowAfterFirst(FakeEmbedder):
        calls = 0

        async def embed(self, texts):
            self.calls += 1
            if self.calls > 1:
                await anyio.sleep(30)
            return await super().embed(texts)

    await add_document(deps, DOC)
    assert documents.REEMBED_BUDGET_S < 75  # hạn chờ của NestJS
    monkeypatch.setattr(documents, "REEMBED_BUDGET_S", 0.5)
    slow = dataclasses.replace(
        deps,
        embedder=SlowAfterFirst(),
        settings=dataclasses.replace(
            deps.settings, embed_batch_size=2, embed_batch_interval_s=0.01
        ),
    )
    with anyio.fail_after(5):
        async with client_for(slow) as c:
            r = await c.post(f"/v1/documents/{DOC}/reembed", json={"dryRun": False})
    assert r.status_code == 200
    assert r.json() == {"chunks": 3, "stale": 3, "updated": 2, "remaining": 1}


@pytest.mark.parametrize(
    "body",
    [{}, {"dryRun": True, "limit": 0}, {"dryRun": True, "limit": 201}, {"dryRun": True, "x": 1}],
)
async def test_bad_body_is_422(deps: Deps, body: dict) -> None:
    async with client_for(deps) as c:
        r = await c.post(f"/v1/documents/{DOC}/reembed", json=body)
    assert r.status_code == 422 and r.json()["code"] == "invalid_request"


async def test_needs_the_service_token(deps: Deps) -> None:
    async with client_for(deps, {"X-Request-Id": "req-12345678"}) as c:
        r = await c.post(f"/v1/documents/{DOC}/reembed", json={"dryRun": True})
    assert r.status_code == 401


@pytest.fixture
def cli_env(db, mongo_uri: str, monkeypatch: pytest.MonkeyPatch) -> None:
    for name, value in {**BASE_ENV, "MONGODB_URI": mongo_uri, "MONGODB_DB": db.name}.items():
        monkeypatch.setenv(name, value)


async def run_cli(*argv: str) -> int:
    return await anyio.to_thread.run_sync(cli.main, list(argv))


async def test_cli_counts_then_updates_every_old_spec(
    deps: Deps, cli_env: None, capsys: pytest.CaptureFixture[str]
) -> None:
    await add_document(deps, DOC)
    await add_document(deps, OTHER, recipe=2)
    await add_document(deps, FAQ, kind="faq")

    assert await run_cli("--dry-run") == 0
    printed = capsys.readouterr().out
    assert printed.splitlines() == [
        f"{DOC} chunks=3 stale=3 updated=0 remaining=3",
        "documents=2 chunks=6 stale=3 updated=0 remaining=3 failed=0 model=fake-embedding",
    ]
    assert SECRET not in printed
    assert await deps.db.kbchunks.count_documents({"embeddingRecipe": 2}) == 3

    assert await run_cli() == 0
    assert capsys.readouterr().out.splitlines() == [
        f"{DOC} chunks=3 stale=3 updated=3 remaining=0",
        "documents=2 chunks=6 stale=3 updated=3 remaining=0 failed=0 model=fake-embedding",
    ]
    assert await deps.db.kbchunks.count_documents({"embeddingRecipe": 2}) == 6
    assert await run_cli() == 0
    assert capsys.readouterr().out.splitlines() == [
        "documents=2 chunks=6 stale=0 updated=0 remaining=0 failed=0 model=fake-embedding"
    ]


async def test_cli_goes_on_until_nothing_is_left(
    deps: Deps, cli_env: None, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    await add_document(deps, DOC)
    monkeypatch.setattr(cli, "MAX_REEMBED_CHUNKS", 2)
    assert await run_cli("--document", DOC) == 0
    assert capsys.readouterr().out.splitlines() == [
        f"{DOC} chunks=3 stale=3 updated=3 remaining=0",
        "documents=1 chunks=3 stale=3 updated=3 remaining=0 failed=0 model=fake-embedding",
    ]


async def test_cli_reports_failed_documents(
    deps: Deps, cli_env: None, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    await add_document(deps, DOC)
    await add_document(deps, OTHER)
    monkeypatch.setattr(cli, "build_embedder", lambda settings: DownEmbedder())
    assert await run_cli() == 1
    printed = capsys.readouterr()
    assert printed.err.splitlines() == [
        f"{DOC} lỗi: server_error",
        f"{OTHER} lỗi: server_error",
    ]
    assert printed.out.splitlines()[-1] == (
        "documents=2 chunks=6 stale=6 updated=0 remaining=6 failed=2 model=fake-embedding"
    )
    assert await run_cli("--document", FAQ) == 1  # không có tài liệu này
    printed = capsys.readouterr()
    assert printed.err.splitlines() == [f"{FAQ} lỗi: document_not_found"]
    assert printed.out == ""


@pytest.mark.parametrize("args", [(), ("--dry-run",)])
async def test_cli_says_when_the_database_has_no_spec(
    deps: Deps, cli_env: None, capsys: pytest.CaptureFixture[str], args: tuple[str, ...]
) -> None:
    await add_document(deps, FAQ, kind="faq")
    assert await run_cli(*args) == 1
    printed = capsys.readouterr()
    assert printed.out == "" and "MONGODB_DB" in printed.err and "Không có đề nào" in printed.err


async def test_cli_with_the_fake_provider_keeps_real_vectors(
    deps: Deps, cli_env: None, capsys: pytest.CaptureFixture[str]
) -> None:
    await add_document(deps, DOC, recipe=2)
    real = {"embeddingModel": "gemini-embedding-2"}
    await deps.db.kbchunks.update_many({}, {"$set": real})
    assert await run_cli() == 1
    assert "fake_embedder_refused" in capsys.readouterr().err
    assert await deps.db.kbchunks.count_documents({**real, "embedding": [0.1]}) == 3


async def test_cli_missing_env_names_only(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    for name in ("AI_SERVICE_TOKEN", "MONGODB_URI", "MONGODB_DB"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("LLM_PROVIDER", "fake")
    assert await run_cli("--dry-run") == 2
    assert "MONGODB_URI" in capsys.readouterr().err


async def test_cli_unreachable_does_not_leak_uri(
    cli_env: None, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    uri = "mongodb://secret-user:secret-pass@127.0.0.1:1/?serverSelectionTimeoutMS=200"
    monkeypatch.setenv("MONGODB_URI", uri)
    assert await run_cli("--dry-run") == 1
    captured = capsys.readouterr()
    assert "secret" not in captured.out + captured.err and "127.0.0.1" not in captured.err
