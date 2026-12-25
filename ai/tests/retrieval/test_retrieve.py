from collections.abc import Mapping, Sequence

import pytest
from answer_fixtures import sample_doc, sample_pages, sample_pdf_pages
from conftest import SearchFixture, make_settings

from pipelines.kb.store import KbPage
from pipelines.llm.embedding import FakeEmbedder
from pipelines.llm.errors import ProviderError
from pipelines.retrieval.embedding_text import EMBEDDING_RECIPE, QUERY_PREFIX
from pipelines.retrieval.retrieve import (
    RetrievalResult,
    RetrievalUnavailable,
    retrieval_settings,
    retrieve,
)
from pipelines.retrieval.search import AtlasChunkSearch, ChunkHit, SearchUnavailable

pytestmark = pytest.mark.anyio

SETTINGS = retrieval_settings(make_settings())


class RecordingEmbedder(FakeEmbedder):
    def __init__(self) -> None:
        super().__init__()
        self.inputs: list[str] = []

    async def embed(self, texts: Sequence[str]) -> list[list[float]]:
        self.inputs.extend(texts)
        return await super().embed(texts)


class StubSearch:
    """`ChunkSearch` giả: biên MongoDB, cho những trạng thái không dựng được trên Atlas local."""

    def __init__(
        self,
        *,
        ready: bool = True,
        models: tuple[str, ...] = ("fake-embedding",),
        recipe: int | None = EMBEDDING_RECIPE,
        vector: list[ChunkHit] | None = None,
        text: list[ChunkHit] | None = None,
        text_error: SearchUnavailable | None = None,
    ) -> None:
        self._ready = ready
        self._models = models
        self._recipe = recipe
        self._vector = vector or []
        self._text = text or []
        self._text_error = text_error

    async def ready(self) -> bool:
        return self._ready

    async def vector(
        self, query_vector: Sequence[float], flt: Mapping[str, str], k: int
    ) -> list[ChunkHit]:
        return self._vector

    async def text(self, query: str, flt: Mapping[str, str], k: int) -> list[ChunkHit]:
        if self._text_error:
            raise self._text_error
        return self._text

    async def embedding_models(self, flt: Mapping[str, str]) -> set[str]:
        return set(self._models)

    async def embedding_recipe(self, flt: Mapping[str, str]) -> int | None:
        return self._recipe


def _ref(pages: Sequence[KbPage], title_prefix: str) -> str:
    (page,) = [p for p in pages if p.section_path[-1].startswith(title_prefix)]
    return page.ref


async def _retrieve(
    fixture: SearchFixture, question: str, embedder: FakeEmbedder | None = None
) -> RetrievalResult:
    return await retrieve(
        question,
        fixture.doc,
        fixture.pages,
        embedder=embedder or FakeEmbedder(),
        search=AtlasChunkSearch(fixture.db["kbchunks"], num_candidates=100),
        settings=SETTINGS,
    )


async def _fail(search: StubSearch, embedder: FakeEmbedder | None = None) -> RetrievalUnavailable:
    pages = sample_pages()
    with pytest.raises(RetrievalUnavailable) as exc:
        await retrieve(
            "Phí chiếm chỗ?",
            sample_doc(pages),
            pages,
            embedder=embedder or FakeEmbedder(),
            search=search,
            settings=SETTINGS,
        )
    return exc.value


@pytest.mark.mongo
async def test_fee_question_finds_task_2(search_db: SearchFixture) -> None:
    result = await _retrieve(search_db, "Phiên sạc 95 phút thì phí chiếm chỗ bao nhiêu?")
    assert _ref(search_db.pages, "3.2.") in [p.ref for p in result.passages[:2]]
    assert 0 < len(result.chunk_refs) <= 8
    assert len(set(result.chunk_refs)) == len(result.chunk_refs)
    assert result.identifier_refs == ()
    assert result.vector_hits > 0 and result.text_hits > 0
    assert result.context_tokens > 0
    assert result.context_tokens <= 4000 or len(result.passages) == 1


@pytest.mark.mongo
async def test_identifier_refs_come_first(search_db: SearchFixture) -> None:
    result = await _retrieve(search_db, "Ví dụ 4 của nhiệm vụ 2 trả về gì?")
    expected = _ref(search_db.pages, "3.2.")
    assert result.identifier_refs[0] == expected
    assert result.passages[0].ref == expected


@pytest.mark.mongo
async def test_query_scrubbed_before_embedding(search_db: SearchFixture) -> None:
    embedder = RecordingEmbedder()
    await _retrieve(search_db, "Em là sv@example.com, phí chiếm chỗ tính sao?", embedder)
    (sent,) = embedder.inputs
    assert sent.startswith(QUERY_PREFIX) and "[email]" in sent
    assert "sv@example.com" not in sent


@pytest.mark.mongo
async def test_english_question_still_retrieves(search_db: SearchFixture) -> None:
    assert (await _retrieve(search_db, "What is the parking fee after 90 minutes?")).passages


@pytest.mark.mongo
async def test_punctuation_only_question(search_db: SearchFixture) -> None:
    result = await _retrieve(search_db, "?!…")
    assert result.text_hits == 0 and result.passages


async def test_index_not_ready() -> None:
    embedder = RecordingEmbedder()
    error = await _fail(StubSearch(ready=False), embedder)
    assert (error.reason, error.retryable) == ("index_not_ready", True)
    assert embedder.inputs == []


@pytest.mark.parametrize(
    "search", [StubSearch(models=()), StubSearch(recipe=None), StubSearch(vector=[], text=[])]
)
async def test_active_run_not_searchable_yet(search: StubSearch) -> None:
    error = await _fail(search)
    assert (error.reason, error.retryable) == ("index_not_ready", True)


async def test_search_failure_is_retryable() -> None:
    hit = ChunkHit("c1", "s1", None, ("1. A",), 0.9)
    error = await _fail(StubSearch(vector=[hit], text_error=SearchUnavailable("search_failed")))
    assert (error.reason, error.retryable) == ("search_failed", True)


@pytest.mark.parametrize(
    "models", [("gemini-embedding-2",), ("fake-embedding", "gemini-embedding-2")]
)
async def test_embedding_model_mismatch(models: tuple[str, ...]) -> None:
    embedder = RecordingEmbedder()
    error = await _fail(StubSearch(models=models), embedder)
    assert (error.reason, error.retryable) == ("embedding_model_mismatch", False)
    assert embedder.inputs == []


@pytest.mark.parametrize("recipe", [0, EMBEDDING_RECIPE - 1, EMBEDDING_RECIPE + 1])
async def test_old_recipe_is_refused(recipe: int) -> None:
    embedder = RecordingEmbedder()
    error = await _fail(StubSearch(recipe=recipe), embedder)
    assert (error.reason, error.retryable) == ("embedding_recipe_mismatch", False)
    assert embedder.inputs == []


@pytest.mark.parametrize("retryable", [True, False])
async def test_provider_error_maps_to_embedding_failed(retryable: bool) -> None:
    class Failing(FakeEmbedder):
        async def embed(self, texts: Sequence[str]) -> list[list[float]]:
            raise ProviderError("gemini", "unavailable", retryable=retryable)

    error = await _fail(StubSearch(), Failing())
    assert (error.reason, error.retryable) == ("embedding_failed", retryable)


async def test_every_named_pdf_section_reaches_the_passages() -> None:
    pages = sample_pdf_pages()
    hit = ChunkHit("c1", "p3", 3, pages[2].section_path, 0.9)
    result = await retrieve(
        "So sánh mục 3.3, mục 3.4 và mục 5.3",
        sample_doc(pages),
        pages,
        embedder=FakeEmbedder(),
        search=StubSearch(vector=[hit]),
        settings=SETTINGS,
    )
    assert [p.ref for p in result.passages] == ["p3", "p5", "p7"]
    assert result.context_tokens <= SETTINGS.context_token_budget
