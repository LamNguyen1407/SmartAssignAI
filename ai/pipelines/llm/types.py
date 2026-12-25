"""Kiểu dùng chung của lớp gọi LLM: tin nhắn, tuỳ chọn, usage, route và provider."""

from collections.abc import AsyncIterator
from dataclasses import dataclass, replace
from typing import Literal, Protocol


@dataclass(frozen=True)
class ChatMessage:
    role: Literal["user", "assistant"]
    content: str


@dataclass(frozen=True)
class Prompt:
    system: str
    messages: tuple[ChatMessage, ...]


@dataclass(frozen=True)
class GenerationOptions:
    max_output_tokens: int
    temperature: float
    thinking: Literal["minimal", "low", "medium", "high"]


@dataclass(frozen=True)
class Usage:
    input_tokens: int = 0
    output_tokens: int = 0
    cached_tokens: int = 0
    thinking_tokens: int = 0
    llm_calls: int = 0
    model: str = ""
    provider: str = ""
    truncated: bool = False  # nhà cung cấp dừng vì hết `max_output_tokens`


def merge_usage(primary: Usage, *others: Usage) -> Usage:
    """Cộng token và số lời gọi; `model`, `provider` là của `primary`."""
    parts = (primary, *others)
    return replace(
        primary,
        input_tokens=sum(u.input_tokens for u in parts),
        output_tokens=sum(u.output_tokens for u in parts),
        cached_tokens=sum(u.cached_tokens for u in parts),
        thinking_tokens=sum(u.thinking_tokens for u in parts),
        llm_calls=sum(u.llm_calls for u in parts),
    )


@dataclass(frozen=True)
class TextDelta:
    text: str


@dataclass(frozen=True)
class Completion:
    """Usage của một lần gọi nhà cung cấp (`llm_calls = 1`, `model` là model được phục vụ)."""

    usage: Usage


@dataclass(frozen=True)
class ModelRoute:
    provider: str
    model: str
    max_input_tokens: int | None = None


def parse_model_route(value: str) -> ModelRoute:
    provider, sep, model = value.partition(":")
    if not sep or not provider or not model:
        raise ValueError("model phải có dạng provider:model")
    return ModelRoute(provider, model, None)


class LlmProvider(Protocol):
    name: str

    def stream(
        self, model: str, prompt: Prompt, options: GenerationOptions
    ) -> AsyncIterator[TextDelta | Completion]: ...


class LlmError(Exception):
    """Lời gọi LLM không trọn vẹn; `complete` gắn `usage` (số lần thử, token chưa biết nên là 0)."""

    usage: Usage = Usage()


class LlmUnavailable(LlmError):
    """Mọi route đều lỗi hoặc bị bỏ trước chữ đầu tiên."""


class StreamInterrupted(LlmError):
    """Nhà cung cấp lỗi sau khi đã có chữ; không chuyển model để khỏi trùng chữ."""


class DeadlineExceeded(LlmError):
    """Hết ngân sách thời gian của câu."""
