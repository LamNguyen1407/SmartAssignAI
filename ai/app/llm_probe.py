"""Gọi thử từng route LLM và embedding: `python -m app.llm_probe [--spec-tokens N]`.

Chạy tay (runbook M1), không bao giờ là điều kiện của test. Không in key hay thân lỗi.
"""

import argparse
import asyncio
import math
import sys
import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from app.settings import load_settings
from pipelines.llm.client import LlmClient
from pipelines.llm.embedding import Embedder, build_embedder
from pipelines.llm.factory import build_llm_client
from pipelines.llm.types import (
    ChatMessage,
    GenerationOptions,
    LlmProvider,
    ModelRoute,
    Prompt,
    parse_model_route,
)

INSTRUCTION_TOKENS = 1500  # chỉ dẫn hệ thống + câu hỏi + chỗ cho lịch sử
COLUMNS = ("route", "requested", "served", "usage fields", "latencyMs", "fitsSpec", "result")


@dataclass(frozen=True)
class ProbeRow:
    route: str
    requested: str
    served: str
    usage_fields: str
    latency_ms: int
    fits_spec: str
    result: str


def fits_spec(route: ModelRoute, spec_tokens: int | None) -> bool | None:
    if spec_tokens is None:
        return None
    if route.max_input_tokens is None:
        return True
    return spec_tokens + INSTRUCTION_TOKENS <= route.max_input_tokens


def format_probe_rows(rows: Sequence[ProbeRow]) -> str:
    lines = [
        "| " + " | ".join(COLUMNS) + " |",
        "|" + "|".join("---" for _ in COLUMNS) + "|",
    ]
    for row in rows:
        lines.append(
            f"| {row.route} | {row.requested} | {row.served} | {row.usage_fields} "
            f"| {row.latency_ms} | {row.fits_spec} | {row.result} |"
        )
    return "\n".join(lines)


def _fits_label(value: bool | None) -> str:
    return "-" if value is None else ("yes" if value else "no")


async def probe(
    routes: Sequence[ModelRoute],
    providers: Mapping[str, LlmProvider],
    embedder: Embedder,
    *,
    spec_tokens: int | None,
    timeout_s: float = 60.0,
) -> tuple[str, int]:
    options = GenerationOptions(max_output_tokens=64, temperature=0.0, thinking="low")
    prompt = Prompt(system="", messages=(ChatMessage("user", "Trả lời đúng một từ: ok"),))
    rows: list[ProbeRow] = []
    failed = False
    for route in routes:
        client = LlmClient(
            providers, [route], first_token_timeout_s=timeout_s, idle_timeout_s=timeout_s
        )
        started = time.monotonic()
        served, usage_fields, result = "-", "-", "ok"
        try:
            _, usage = await client.complete(prompt, options, deadline=started + timeout_s)
            served = usage.model
            usage_fields = (
                f"in={usage.input_tokens} out={usage.output_tokens} "
                f"cached={usage.cached_tokens} think={usage.thinking_tokens}"
            )
        except Exception as error:  # noqa: BLE001 - chỉ in tên lớp lỗi, không in thân lỗi
            failed = True
            result = f"error: {type(error).__name__}"
        rows.append(
            ProbeRow(
                f"{route.provider}:{route.model}",
                route.model,
                served,
                usage_fields,
                round((time.monotonic() - started) * 1000),
                _fits_label(fits_spec(route, spec_tokens)),
                result,
            )
        )
    text = format_probe_rows(rows)
    try:
        vectors = await embedder.embed(["xin chào", "bài tập lớn"])
        norm = math.sqrt(sum(x * x for x in vectors[0]))
        text += f"\n\nembedding: model={embedder.model} count={len(vectors)} dims={len(vectors[0])} norm={norm:.3f}"
    except Exception as error:  # noqa: BLE001
        failed = True
        text += f"\n\nembedding: error: {type(error).__name__}"
    return text, 1 if failed else 0


async def _main(spec_tokens: int | None) -> int:
    settings = load_settings()
    values = [
        settings.answer_model_primary,
        settings.answer_model_fallback,
        settings.aux_model_primary,
        settings.aux_model_fallback,
    ]
    routes: list[ModelRoute] = []
    for value in dict.fromkeys(values):
        route = parse_model_route(value)
        if route.provider == "groq":
            route = ModelRoute(route.provider, route.model, settings.groq_max_input_tokens)
        routes.append(route)
    client = build_llm_client(
        routes,
        gemini_api_key=settings.gemini_api_key,
        groq_api_key=settings.groq_api_key,
        first_token_timeout_s=settings.llm_first_token_timeout_s,
        idle_timeout_s=settings.llm_idle_timeout_s,
    )
    text, code = await probe(
        routes,
        client._providers,
        build_embedder(settings),
        spec_tokens=spec_tokens,
    )
    print(text)
    return code


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="app.llm_probe")
    parser.add_argument("--spec-tokens", type=int, default=None)
    args = parser.parse_args(argv)
    return asyncio.run(_main(args.spec_tokens))


if __name__ == "__main__":
    sys.exit(main())
