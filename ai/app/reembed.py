"""Nhúng lại mọi đề có chunk theo công thức cũ: `python -m app.reembed [--dry-run] [--document ID]`.

Exit 0 khi xong, 1 khi còn đề lỗi, 2 khi thiếu biến môi trường. Chỉ in id và số đếm.
"""

import argparse
import asyncio
import sys
from dataclasses import replace

from pymongo import AsyncMongoClient
from pymongo.errors import PyMongoError

from app.settings import Settings, SettingsError, load_settings
from pipelines.kb.reembed import MAX_REEMBED_CHUNKS, ReembedResult, reembed_document
from pipelines.kb.store import KbStore
from pipelines.llm.embedding import Embedder, build_embedder
from pipelines.llm.errors import ProviderError


async def _reembed_all(
    kb: KbStore, embedder: Embedder, settings: Settings, document_id: str, *, dry_run: bool
) -> ReembedResult | None:
    """Gọi lại tới khi hết chunk cũ; kết quả cộng dồn. `None` khi không có tài liệu."""
    total: ReembedResult | None = None
    while True:
        step = await reembed_document(
            kb,
            embedder,
            document_id,
            dry_run=dry_run,
            limit=MAX_REEMBED_CHUNKS,
            batch_size=settings.embed_batch_size,
            batch_interval_s=settings.embed_batch_interval_s,
        )
        if step is None:
            return total
        total = (
            step
            if total is None
            else replace(total, updated=total.updated + step.updated, remaining=step.remaining)
        )
        if dry_run or step.remaining == 0:
            return total
        await asyncio.sleep(settings.embed_batch_interval_s)


async def _run(settings: Settings, only: str | None, *, dry_run: bool) -> int:
    failed = False
    embedder = build_embedder(settings)
    async with AsyncMongoClient(settings.mongodb_uri) as client:
        kb = KbStore(client[settings.mongodb_db])
        for document_id in [only] if only else await kb.spec_document_ids():
            try:
                result = await _reembed_all(kb, embedder, settings, document_id, dry_run=dry_run)
            except ProviderError as error:
                failed = True
                print(f"{document_id} lỗi: {error.code}", file=sys.stderr)
                continue
            if result is None:
                if only:
                    failed = True
                    print(f"{document_id} lỗi: document_not_found", file=sys.stderr)
            elif result.stale or only:
                print(
                    f"{document_id} chunks={result.chunks} stale={result.stale} "
                    f"updated={result.updated} remaining={result.remaining}"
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
