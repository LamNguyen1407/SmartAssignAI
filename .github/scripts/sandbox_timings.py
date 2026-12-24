"""In thời gian của những lượt sandbox sát giới hạn nhất, dạng bảng Markdown.

Chỉ để đọc: job CI `sandbox` chạy trên amd64, còn giới hạn được chọn từ số đo trên arm64.
Đúng hay sai do `pytest -m sandbox` quyết định. Chạy từ `ai/` với `PYTHONPATH=.`, cần `DOCKER_HOST` như `runner`.
"""

import json
import time

from evaluation.fixture_zips import FIXTURES_DIR
from evaluation.m4_bench import attack_check_input, attack_config
from runner.docker_sandbox import DockerSandbox
from runner.pipeline import SANITIZER_ENV, run_self_check
from runner.sandbox import WORK_ROOT, SandboxRun
from runner.settings import check_config, load_sandbox_settings

ATTACKS = ("procfd-flood", "include-dev-zero", "template-bomb")
ASAN_RUNS = 5


def main() -> None:
    settings = load_sandbox_settings()
    cfg = check_config(settings)
    sandbox = DockerSandbox.from_env(image=settings.image, runner_id="ci-timings")
    print("| Lượt | Kết quả | Thời gian (ms) | Giới hạn (ms) |\n|---|---|---|---|")

    folder = FIXTURES_DIR / "sandbox-attacks"
    manifest = {
        item["id"]: item for item in json.loads((folder / "manifest.json").read_text("utf-8"))
    }
    for name in ATTACKS:
        is_run = manifest[name]["phase"] == "run"
        inp = attack_check_input((folder / name / "prog.cpp").read_bytes(), with_case=is_run)
        started = time.monotonic()
        result = run_self_check(
            inp, sandbox, attack_config(cfg, manifest[name]), lambda _stage: None
        )
        total_ms = round((time.monotonic() - started) * 1000)
        if is_run:
            case = result.tests.groups[0].cases[0]
            limit = round(cfg.run_limits.wall_s * 1000)
            print(f"| {name}: chạy | {case.verdict} | {case.duration_ms} | {limit} |")
        else:
            limit = round(cfg.compile_limits.wall_s * 1000)
            print(f"| {name}: cả lượt | biên dịch {result.compile.status} | {total_ms} | {limit} |")

    argv = ("g++", "-fsanitize=address,undefined", "-g", "-o", "prog", "prog.cpp")
    with sandbox.workspace({"b0/prog.cpp": b"int main() { return 0; }\n"}) as workspace:
        built = workspace.run(
            SandboxRun(argv=argv, cwd="b0", limits=cfg.compile_limits, writable=True)
        )
        program = SandboxRun(
            argv=(f"{WORK_ROOT}/b0/prog",), cwd="b0", limits=cfg.sanitizer_limits, env=SANITIZER_ENV
        )
        runs = [workspace.run(program) for _ in range(ASAN_RUNS)] if built.exit_code == 0 else []
    codes = sorted({run.exit_code for run in runs}) or f"không biên dịch được ({built.exit_code})"
    slowest = max((run.duration_ms for run in runs), default=0)
    limit = round(cfg.sanitizer_limits.wall_s * 1000)
    print(
        f"| ASan khởi động: chậm nhất trong {ASAN_RUNS} lượt | mã thoát {codes} | {slowest} | {limit} |"
    )


if __name__ == "__main__":
    main()
