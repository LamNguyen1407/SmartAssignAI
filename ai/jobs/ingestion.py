"""Pipeline nạp tài liệu: GridFS -> bộ đọc -> chunk -> embedding -> kho tri thức (B3)."""

import asyncio
import logging
import time
from collections.abc import Callable
from dataclasses import asdict, dataclass
from typing import Protocol

from bson import ObjectId
from gridfs import AsyncGridFSBucket
from gridfs.errors import NoFile
from pymongo.asynchronous.database import AsyncDatabase

from app.logging import error_fields, log_event
from app.settings import Settings
from jobs.queue import ClaimedJob, JobError, JobQueue
from pipelines.kb.change_summary import summarize_changes
from pipelines.kb.chunking import ChunkContext, build_chunks
from pipelines.kb.identifiers import suggest_identifiers
from pipelines.kb.outcomes import suggest_outcomes
from pipelines.kb.store import KbChunk, KbDocument, KbPage, KbStore, faq_page_text
from pipelines.kb.tokens import estimate_tokens
from pipelines.kb.version_diff import diff_versions, to_json
from pipelines.llm.client import LlmClient
from pipelines.llm.embedding import Embedder
from pipelines.llm.errors import ProviderError
from pipelines.llm.types import GenerationOptions, LlmError
from pipelines.readers import (
    ReaderError,
    ReaderLimits,
    ReadResult,
    Unit,
    read_document_isolated,
)
from pipelines.readers.headings import section_no
from pipelines.retrieval.embedding_text import EMBEDDING_RECIPE, document_embedding_text

logger = logging.getLogger("ai.ingestion")

MESSAGES = {
    "no_text_layer": "PDF không có lớp chữ",
    "encrypted": "Tệp được mã hoá",
    "empty_document": "Tài liệu không có nội dung",
    "parse_failed": "Không đọc được tệp",
    "limit_exceeded": "Tệp vượt giới hạn cho phép",
    "storage_not_found": "Không tìm thấy tệp đã tải lên",
    "provider_unavailable": "Dịch vụ embedding không khả dụng",
    "internal_error": "Lỗi nội bộ",
}


class StorageNotFound(Exception):
    pass


class FileTooLarge(Exception):
    pass


class FileSource(Protocol):
    async def read(self, storage_id: str, *, max_bytes: int) -> bytes: ...


class GridFsFileSource:
    def __init__(self, db: AsyncDatabase, bucket_name: str) -> None:
        self._bucket = AsyncGridFSBucket(db, bucket_name=bucket_name)

    async def read(self, storage_id: str, *, max_bytes: int) -> bytes:
        if not ObjectId.is_valid(storage_id):
            raise StorageNotFound(storage_id)
        try:
            stream = await self._bucket.open_download_stream(ObjectId(storage_id))
        except NoFile as err:
            raise StorageNotFound(storage_id) from err
        try:
            if stream.length > max_bytes:
                raise FileTooLarge(storage_id)
            return await stream.read()
        finally:
            await stream.close()


@dataclass(frozen=True)
class IngestionDeps:
    kb: KbStore
    queue: JobQueue
    files: FileSource
    embedder: Embedder
    settings: Settings
    read: Callable[[str, bytes, ReaderLimits], ReadResult] = read_document_isolated
    summarizer: LlmClient | None = None  # None: chỉ so khác biệt, không viết nháp tóm tắt


class _LeaseLost(Exception):
    """Worker mất lease (hết hạn, hoặc job bị huỷ): thoát im lặng, dọn phần của mình."""


def _faq_result(faq: dict) -> ReadResult:
    """Một mục FAQ là một đơn vị, đứng vào chỗ kết quả của bộ đọc (Q23)."""
    seq = faq["seq"]
    text = faq_page_text(faq["question"], faq["answer"])
    unit = Unit(ref=f"f{seq}", page=None, section_path=(f"FAQ {seq}",), text=text)
    return ReadResult(units=(unit,), warnings=())


async def _compare_with_previous(
    deps: IngestionDeps, job_id: str, previous_id: str, pages: list[KbPage], document: KbDocument
) -> tuple[dict, list[dict]]:
    """Khác biệt và nháp tóm tắt cho `result`, kèm cảnh báo.

    Bản đề mới dùng được mà không cần hai thứ này, nên mọi lỗi ở đây chỉ thành cảnh báo (B6).
    """
    settings = deps.settings
    found: dict = {"versionDiff": None, "changeSummaryDraft": None}
    try:
        previous = await deps.kb.get_document(previous_id)
        old_pages = await deps.kb.load_active_pages(previous_id)
        same_source = previous is not None and (
            (previous.assignment_id, previous.kind) == (document.assignment_id, document.kind)
        )
        if previous is None or not same_source or not old_pages:
            return found, [{"code": "previous_version_not_found", "count": 1}]
        # so từng từ tốn CPU: để ngoài event loop như bước đọc tệp (B8)
        diff = await asyncio.to_thread(
            diff_versions,
            old_pages,
            pages,
            old_format=previous.format,
            new_format=document.format,
            limits=settings.reader_limits,
            title_cutoff=settings.diff_title_cutoff,
            max_sections=settings.diff_max_sections,
            max_section_chars=settings.diff_max_section_chars,
        )
        found["versionDiff"] = to_json(diff, previous_id, previous.version)
    except Exception as err:  # noqa: BLE001 - chỉ ghi kiểu lỗi và vị trí
        logger.error(
            "version_diff_failed", extra={"fields": {"jobId": job_id, **error_fields(err)}}
        )
        return found, [{"code": "version_diff_failed", "count": 1}]

    if deps.summarizer is None or not diff.sections:
        return found, []
    try:
        draft = await summarize_changes(
            diff,
            deps.summarizer,
            old_version=previous.version,
            new_version=document.version,
            options=GenerationOptions(
                max_output_tokens=1024,
                temperature=settings.llm_temperature,
                thinking=settings.aux_thinking,
            ),
            deadline=time.monotonic() + settings.summary_deadline_s,
            max_chars=settings.change_summary_max_chars,
        )
        if draft is not None:
            found["changeSummaryDraft"] = {"text": draft.text, "model": draft.model}
            return found, []
        log_event(logger, "change_summary_failed", jobId=job_id, error="empty")
    except LlmError as err:
        log_event(logger, "change_summary_failed", jobId=job_id, error=type(err).__name__)
    except Exception as err:  # noqa: BLE001 - chỉ ghi kiểu lỗi và vị trí
        logger.error(
            "change_summary_failed", extra={"fields": {"jobId": job_id, **error_fields(err)}}
        )
    return found, [{"code": "change_summary_failed", "count": 1}]


async def run_ingestion(claimed: ClaimedJob, deps: IngestionDeps) -> None:
    job = claimed.job
    document_id = job.document_id
    assert document_id is not None  # job ingestion luôn gắn tài liệu
    body = job.payload
    kind = body.get("kind", "spec")
    settings = deps.settings
    run_id = str(ObjectId())
    prev = await deps.kb.get_document(document_id)
    wrote = False
    activated = False
    completed = False

    async def beat(stage: str) -> None:
        if not await deps.queue.heartbeat(claimed, stage):
            raise _LeaseLost

    async def cleanup() -> None:
        if activated:
            await deps.kb.restore_active(document_id, run_id, prev)
        if wrote:
            await deps.kb.delete_run(document_id, run_id)

    log_event(logger, "ingestion_started", jobId=job.job_id, documentId=document_id)
    try:
        await beat("reading")
        if kind == "faq":
            result = _faq_result(body["faq"])
        else:
            data = await deps.files.read(body["storageId"], max_bytes=settings.spec_max_bytes)
            result = await asyncio.to_thread(
                deps.read, body["format"], data, settings.reader_limits
            )
        units = result.units

        await beat("chunking")
        spec_tokens = estimate_tokens(
            "\n\n".join(u.text for u in units), settings.token_chars_per_token
        )
        warnings = [{"code": w.code, "count": w.count} for w in result.warnings]
        if kind == "spec" and spec_tokens > settings.full_context_token_budget:
            warnings.append({"code": "exceeds_full_context_budget", "count": spec_tokens})
        context = ChunkContext(
            course_name=body["context"]["courseName"],
            assignment_title=body["context"]["assignmentTitle"],
            version=body["version"],
        )
        drafts = build_chunks(units, context, settings.chunk_max_chars)
        inputs = [document_embedding_text(d.context_note, d.text) for d in drafts]

        await beat("embedding")
        vectors: list[list[float]] = []
        step = settings.embed_batch_size
        for start in range(0, len(inputs), step):
            if start:
                await asyncio.sleep(settings.embed_batch_interval_s)
            vectors.extend(await deps.embedder.embed(inputs[start : start + step]))
            await beat("embedding")
        if len(vectors) != len(drafts):
            raise ProviderError("embedding", "bad_embedding_response", retryable=False)

        await beat("storing")
        wrote = True
        pages = [
            KbPage(
                document_id=document_id,
                run_id=run_id,
                order=i,
                ref=u.ref,
                page=u.page,
                section_path=u.section_path,
                section_no=section_no(u.section_path),
                text=u.text,
            )
            for i, u in enumerate(units)
        ]
        await deps.kb.insert_pages(pages)
        await deps.kb.insert_chunks(
            [
                KbChunk(
                    document_id=document_id,
                    assignment_id=body["assignmentId"],
                    course_id=body["courseId"],
                    kind=kind,
                    version=body["version"],
                    ref=d.ref,
                    page=d.page,
                    section_path=d.section_path,
                    section_no=section_no(d.section_path),
                    text=d.text,
                    context_note=d.context_note,
                    embedding=v,
                    embedding_model=deps.embedder.model,
                    embedding_recipe=EMBEDDING_RECIPE,
                    run_id=run_id,
                )
                for d, v in zip(drafts, vectors, strict=True)
            ]
        )
        await beat("storing")
        document = KbDocument(
            document_id=document_id,
            assignment_id=body["assignmentId"],
            course_id=body["courseId"],
            version=body["version"],
            format=body.get("format", "faq"),
            active_run_id=run_id,
            spec_tokens=spec_tokens,
            unit_count=len(units),
            kind=kind,
        )
        expected = prev.active_run_id if prev else None
        if not await deps.kb.activate(document, expected_run_id=expected):
            await cleanup()
            return
        activated = True

        compared: dict = {}
        previous_id = body.get("previousDocumentId")
        if previous_id is not None:
            await beat("comparing")
            compared, more_warnings = await _compare_with_previous(
                deps, job.job_id, previous_id, pages, document
            )
            warnings += more_warnings

        outcome = {
            "ingestRunId": run_id,
            "unitCount": len(units),
            "chunkCount": len(drafts),
            "specTokens": spec_tokens,
            "tokenEstimate": f"chars/{settings.token_chars_per_token:.1f}",
            "outline": [
                {
                    "ref": u.ref,
                    "page": u.page,
                    "sectionPath": list(u.section_path),
                    "sectionNo": section_no(u.section_path),
                }
                for u in units
            ],
            "warnings": warnings,
            "suggestions": {
                "protectedIdentifiers": suggest_identifiers(units),
                "outcomes": [asdict(s) for s in suggest_outcomes(units)],
            }
            if kind == "spec"
            else {"protectedIdentifiers": []},
            "embeddingModel": deps.embedder.model,
            **compared,
        }
        if not await deps.queue.complete(claimed, outcome):
            await cleanup()
            return
        completed = True
    except _LeaseLost:
        await cleanup()
        return
    except Exception as err:  # noqa: BLE001 - chỉ ghi kiểu lỗi và vị trí
        if completed:
            log_event(logger, "ingestion_post_complete_failed", jobId=job.job_id)
            return
        await cleanup()
        error, retryable = _classify(err)
        if error.code == "internal_error":
            logger.error(
                "ingestion_internal_error",
                extra={"fields": {"jobId": job.job_id, **error_fields(err)}},
            )
        await deps.queue.fail(claimed, error, retryable=retryable)
        return

    if prev is not None and prev.active_run_id != run_id:
        try:
            await deps.kb.delete_run(document_id, prev.active_run_id)
        except Exception as err:  # noqa: BLE001 - chỉ ghi kiểu lỗi và vị trí
            logger.error(
                "ingestion_old_run_cleanup_failed",
                extra={"fields": {"jobId": job.job_id, **error_fields(err)}},
            )
    log_event(logger, "ingestion_done", jobId=job.job_id, chunkCount=len(drafts))


def _classify(err: Exception) -> tuple[JobError, bool]:
    def build(code: str) -> JobError:
        return JobError(code, MESSAGES[code])

    if isinstance(err, ReaderError):
        return JobError(err.code, MESSAGES.get(err.code, MESSAGES["parse_failed"])), False
    if isinstance(err, FileTooLarge):
        return build("limit_exceeded"), False
    if isinstance(err, StorageNotFound):
        return build("storage_not_found"), False
    if isinstance(err, ProviderError):
        return build("provider_unavailable"), err.retryable
    return build("internal_error"), True
