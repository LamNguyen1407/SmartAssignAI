"""Nhúng lại đề có chunk theo công thức hoặc model cũ.

`python -m app.reembed [--dry-run] [--document ID]`

Dòng cuối là tổng số đếm. Exit 0 khi xong, 1 khi còn đề lỗi hoặc không có đề nào, 2 khi thiếu biến
môi trường. Chỉ in id và số đếm.
"""

import argparse
import asyncio
import sys

from pymongo import AsyncMongoClient
from pymongo.errors import PyMongoError

from app.settings import Settings, SettingsError, load_settings
from pipelines.kb.reembed import MAX_REEMBED_CHUNKS, reembed_document
from pipelines.kb.store import KbStore
from pipelines.llm.embedding import Embedder, build_embedder
from pipelines.llm.errors import ProviderError


async def _reembed_all(
    kb: KbStore, embedder: Embedder, settings: Settings, document_id: str
) -> None:
    """Gọi lại tới khi hết chunk cũ hoặc tài liệu bị gỡ."""
    while True:
        step = await reembed_document(
            kb,
            embedder,
            document_id,
            dry_run=False,
            limit=MAX_REEMBED_CHUNKS,
            batch_size=settings.embed_batch_size,
            batch_interval_s=settings.embed_batch_interval_s,
        )
        if step is None or step.remaining == 0:
            return
        await asyncio.sleep(settings.embed_batch_interval_s)


async def _run(settings: Settings, only: str | None, *, dry_run: bool) -> int:
    documents = chunks = stale = remaining = failed = 0
    embedder = build_embedder(settings)
    async with AsyncMongoClient(settings.mongodb_uri) as client:
        kb = KbStore(client[settings.mongodb_db])
        for document_id in [only] if only else await kb.spec_document_ids():
            before = await reembed_document(kb, embedder, document_id, dry_run=True)
            if before is None:
                continue
            left = before.stale
            if before.stale and not dry_run:
                try:
                    await _reembed_all(kb, embedder, settings, document_id)
                except ProviderError as error:
                    failed += 1
                    print(f"{document_id} lỗi: {error.code}", file=sys.stderr)
                after = await reembed_document(kb, embedder, document_id, dry_run=True)
                left = after.stale if after else 0
            documents += 1
            chunks += before.chunks
            stale += before.stale
            remaining += left
            if before.stale:
                print(
                    f"{document_id} chunks={before.chunks} stale={before.stale} "
                    f"updated={before.stale - left} remaining={left}"
                )
    if documents == 0:
        # không phải "đã xong": thường là trỏ nhầm database
        message = (
            f"{only} lỗi: document_not_found"
            if only
            else "Không có đề nào đã nạp trong database này; kiểm MONGODB_URI và MONGODB_DB"
        )
        print(message, file=sys.stderr)
        return 1
    print(
        f"documents={documents} chunks={chunks} stale={stale} "
        f"updated={stale - remaining} remaining={remaining} failed={failed} "
        f"model={embedder.model}"
    )
    return 1 if failed else 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="app.reembed")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--document", metavar="ID")
    args = parser.parse_args(argv)
    try:
        settings = load_settings()
    except SettingsError as error:
        print(str(error), file=sys.stderr)
        return 2
    try:
        return asyncio.run(_run(settings, args.document, dry_run=args.dry_run))
    except PyMongoError as error:
        # chỉ tên lỗi và mã: thông điệp của driver có địa chỉ máy chủ
        code = getattr(error, "code", None)
        print(f"Lỗi MongoDB: {type(error).__name__} (code={code})", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
