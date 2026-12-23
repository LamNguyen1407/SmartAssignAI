"""Kiểm nhanh những gì `runner` cần: MongoDB, Docker, image (`python -m runner health`)."""

import asyncio
from collections.abc import Callable

from pymongo import AsyncMongoClient

from runner.docker_sandbox import DOCKER_HOST_HINT, DockerSandbox, SandboxImageMissing
from runner.sandbox import SandboxUnavailable
from runner.settings import RunnerSettings

_TIMEOUT_S = 5
_BUILD_STATIC = "docker build -t {image} -f ai/runner/static.Dockerfile ai/runner"


def check_health(
    settings: RunnerSettings,
    *,
    docker_factory: Callable[..., DockerSandbox] = DockerSandbox.from_env,
    mongo_factory: Callable[..., AsyncMongoClient] = AsyncMongoClient,
) -> dict[str, str]:
    """Lỗi chỉ báo tên lớp exception: chữ của exception có thể chứa URI kèm mật khẩu."""
    mongo = asyncio.run(_check_mongo(settings.mongodb_uri, mongo_factory))
    docker, image = _check_docker(settings, settings.sandbox.image, docker_factory)
    static = settings.static.image
    static_docker, static_image = _check_docker(settings, static, docker_factory)
    if static_docker == "ok" and static_image != "ok":
        static_image = f"missing: {_BUILD_STATIC.format(image=static)}"
    # Thiếu image S4 chỉ làm bài đánh giá mất phần cppcheck, nên không đổi `status` (D56).
    ok = mongo == docker == image == "ok"
    return {
        "status": "ok" if ok else "error",
        "mongo": mongo,
        "docker": docker,
        "image": image,
        "staticImage": static_image,
    }


async def _check_mongo(uri: str, factory: Callable[..., AsyncMongoClient]) -> str:
    try:
        client = factory(uri, serverSelectionTimeoutMS=_TIMEOUT_S * 1000)
        try:
            await client.admin.command("ping")
        finally:
            await client.close()
    except Exception as exc:  # noqa: BLE001
        return type(exc).__name__
    return "ok"


def _check_docker(
    settings: RunnerSettings, image: str, factory: Callable[..., DockerSandbox]
) -> tuple[str, str]:
    try:
        factory(image=image, runner_id=settings.runner_id, timeout_s=_TIMEOUT_S).ping()
    except SandboxImageMissing:
        return "ok", f"missing: docker pull {image}"
    except SandboxUnavailable as exc:
        return f"{type(exc.__cause__ or exc).__name__}; thử đặt {DOCKER_HOST_HINT}", "unknown"
    return "ok", "ok"
