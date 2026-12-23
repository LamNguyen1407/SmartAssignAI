"""Tạo và kiểm search index của `kbchunks`: `python -m app.search_indexes [--wait GIÂY]`.

Exit 0 khi cả hai index `queryable` và khớp định nghĩa, 1 khi chưa, 2 khi thiếu biến môi trường.
Không in URI.
"""

import argparse
import asyncio
import os
import sys

from pymongo import AsyncMongoClient
from pymongo.errors import PyMongoError

from pipelines.kb.store import KbStore
from pipelines.retrieval.indexes import (
    EMBEDDING_DIMS,
    IndexState,
    ensure_search_indexes,
    index_states,
    wait_queryable,
)

ENV_URI = "MONGODB_URI"
ENV_DB = "MONGODB_DB"
COLUMNS = ("name", "exists", "status", "queryable", "matches")


async def _ensure(uri: str, db_name: str, wait_s: float | None) -> list[IndexState]:
    async with AsyncMongoClient(uri) as client:
        db = client[db_name]
        await KbStore(db).ensure_indexes()
        coll = db["kbchunks"]
        await ensure_search_indexes(coll, dims=EMBEDDING_DIMS)
        if wait_s is not None:
            await wait_queryable(coll, dims=EMBEDDING_DIMS, timeout_s=wait_s)
        return await index_states(coll, dims=EMBEDDING_DIMS)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="app.search_indexes")
    parser.add_argument("--wait", type=float, default=None, metavar="SECONDS")
    args = parser.parse_args(argv)
    env = {name: (os.environ.get(name) or "").strip() for name in (ENV_URI, ENV_DB)}
    missing = [name for name, value in env.items() if not value]
    if missing:
        print("Thiếu biến môi trường: " + ", ".join(missing), file=sys.stderr)
        return 2
    try:
        states = asyncio.run(_ensure(env[ENV_URI], env[ENV_DB], args.wait))
    except PyMongoError as error:
        # chỉ tên lỗi và mã: thông điệp của driver có địa chỉ máy chủ
        code = getattr(error, "code", None)
        print(f"Lỗi MongoDB: {type(error).__name__} (code={code})", file=sys.stderr)
        return 1
    print(" | ".join(COLUMNS))
    for s in states:
        print(" | ".join(str(v) for v in (s.name, s.exists, s.status, s.queryable, s.matches)))
    return 0 if all(s.queryable and s.matches for s in states) else 1


if __name__ == "__main__":
    sys.exit(main())
