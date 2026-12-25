import logging

import pytest
from conftest import make_settings

from app.deps import build_deps, close_deps
from pipelines.retrieval.indexes import VECTOR_INDEX, vector_index_model

pytestmark = [pytest.mark.mongo, pytest.mark.anyio]


def mismatches(caplog: pytest.LogCaptureFixture) -> list[dict]:
    return [r.fields for r in caplog.records if r.getMessage() == "search_index_mismatch"]


async def test_mismatched_index_is_logged(
    db, mongo_uri: str, caplog: pytest.LogCaptureFixture
) -> None:
    await db.create_collection("kbchunks")
    await db.kbchunks.create_search_index(vector_index_model(4))
    with caplog.at_level(logging.INFO, logger="ai.deps"):
        built = await build_deps(make_settings(mongodb_uri=mongo_uri, mongodb_db=db.name))
    await close_deps(built)
    assert mismatches(caplog) == [{"name": VECTOR_INDEX}]


async def test_matching_indexes_are_not_logged(
    db, mongo_uri: str, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.INFO, logger="ai.deps"):
        for _ in range(2):  # lần hai đọc định nghĩa đã lưu
            await close_deps(
                await build_deps(make_settings(mongodb_uri=mongo_uri, mongodb_db=db.name))
            )
    assert mismatches(caplog) == []
