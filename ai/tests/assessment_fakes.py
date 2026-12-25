"""Sandbox giả trả kết quả của một bài đúng trên đề mẫu, dùng chung cho test đánh giá cục bộ."""

from collections.abc import Mapping

from evaluation.assessment_config import load_local_config
from evaluation.fixture_zips import FIXTURES_DIR
from runner.pipeline import _case_files
from runner.sandbox import SandboxResult, SandboxRun, fake_result

SAMPLE_CONFIG = FIXTURES_DIR / "sample-spec" / "assessment" / "config.json"

EXIT_STATS = b"AddressSanitizer exit stats:\nStats: 0M malloced\n"
CLEAN_CPPCHECK = b'<results version="2"><errors></errors></results>'


def _case_key(args: tuple[str, ...], files: Mapping[str, bytes]) -> tuple[object, ...]:
    """Workspace của case không mang tên case: nhận ra nó bằng đối số và nội dung input."""
    return args, tuple(sorted(files.items()))


_GROUPS = (
    load_local_config(SAMPLE_CONFIG)
    .check_input({"charging.cpp": b""}, label="fake", review_allowed=False)
    .groups
)
_CASES = {
    _case_key(
        (case.name,) if group.snapshot.kind == "driver" else case.args, _case_files(case)
    ): case
    for group in _GROUPS
    for case in group.files.cases
}
assert len(_CASES) == sum(len(group.files.cases) for group in _GROUPS)


def reference_run(run: SandboxRun, _files: Mapping[str, bytes]) -> SandboxResult:
    """Biên dịch được, đúng mọi case của ba nhóm, sanitizer sạch và cppcheck không có phát hiện."""
    if run.argv[0] == "g++":
        return fake_result()
    if run.argv[0] == "sh":
        return fake_result(stderr=CLEAN_CPPCHECK)
    case = _CASES[_case_key(run.argv[1:], run.inputs.files)]  # type: ignore[union-attr]
    return fake_result(case.exit_code, case.expected, EXIT_STATS if run.env else b"")
