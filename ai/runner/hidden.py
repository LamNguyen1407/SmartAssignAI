"""Nhóm test ẩn: tự kiểm tra không bao giờ chạy, chế độ đánh giá chạy nhưng không lưu nội dung (D28)."""

from dataclasses import replace

from runner.models import AssessmentResultView
from runner.pipeline import CheckInput


def public_only(inp: CheckInput) -> CheckInput:
    groups = [group for group in inp.groups if group.snapshot.visibility == "public"]
    return replace(inp, groups=groups)


def redact_hidden[T: AssessmentResultView](result: T) -> T:
    """Bản sao giữ mọi khoá; nhóm ẩn chỉ còn tên case, verdict và số đếm."""
    redacted = result.model_copy(deep=True)
    hidden_ids: set[str] = set()
    for group in redacted.tests.groups:
        if group.visibility != "hidden":
            continue
        hidden_ids.add(group.group_id)
        if group.build is not None:
            group.build.log = ""
        for case in group.cases:
            case.exit_code = None
            case.expected_exit_code = None
            case.duration_ms = None
            case.diff = None
            case.stderr = None
    for finding in redacted.tests.memory.findings:
        if finding.group_id in hidden_ids:
            finding.summary = ""
    return redacted
