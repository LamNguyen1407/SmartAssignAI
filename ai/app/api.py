"""Điểm vào FastAPI của `ai-api`: `uvicorn app.api:create_app --factory`."""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.auth import ApiError, RequestIdMiddleware
from app.deps import Deps, build_deps, close_deps
from app.logging import configure_logging, error_fields
from app.routes import (
    answers,
    assessments,
    documents,
    feedback,
    health,
    ingestions,
    job_stats,
    jobs,
    reports,
)
from app.settings import Settings, load_settings

logger = logging.getLogger("ai.api")


def create_app(settings: Settings | None = None, deps: Deps | None = None) -> FastAPI:
    resolved = deps.settings if deps is not None else (settings or load_settings())
    configure_logging(resolved.log_level)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        if deps is not None:
            app.state.deps = deps
            yield
            return
        try:
            built = await build_deps(resolved)
            app.state.deps = built
            try:
                yield
            finally:
                await close_deps(built)
        except Exception as err:  # noqa: BLE001 - chỉ ghi kiểu lỗi và vị trí
            logger.error("api_lifespan_failed", extra={"fields": error_fields(err)})
            # Starlette đưa nguyên traceback thành chữ của một dòng log: chỉ để lại tên lỗi
            raise RuntimeError(f"api_lifespan_failed: {type(err).__name__}") from None

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.settings = resolved
    if deps is not None:
        app.state.deps = deps
    app.add_middleware(RequestIdMiddleware)
    app.include_router(health.router)
    app.include_router(ingestions.router)
    app.include_router(jobs.router)
    app.include_router(documents.router)
    app.include_router(answers.router)
    app.include_router(feedback.router)
    app.include_router(assessments.router)
    app.include_router(job_stats.router)
    app.include_router(reports.router)

    @app.exception_handler(ApiError)
    async def api_error(request: Request, exc: ApiError) -> JSONResponse:
        return JSONResponse({"code": exc.code, "message": exc.message}, status_code=exc.status)

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request: Request, exc: RequestValidationError) -> JSONResponse:
        # chỉ loc và type: input/msg/ctx có thể chứa câu hỏi hoặc chữ của đề
        parts = [".".join(str(p) for p in err["loc"]) + f": {err['type']}" for err in exc.errors()]
        return JSONResponse(
            {"code": "invalid_request", "message": "; ".join(parts)}, status_code=422
        )

    return app
