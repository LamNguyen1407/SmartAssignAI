"""S4, phần lizard: độ phức tạp vòng theo hàm. Chỉ đọc văn bản, không chạy code của bài."""

from collections.abc import Mapping

import lizard

from cpp.scan import Scan
from pipelines.isolation import IsolatedCalls
from runner.models import FunctionMetric

_MAX_NAME_CHARS = 200  # lizard ghép tên lớp bao ngoài vào, nên tên có thể dài bằng cả file


def measure_functions(sources: Mapping[str, str], *, max_functions: int) -> list[FunctionMetric]:
    functions = [item for name, text in sources.items() for item in _measure_file(name, text)]
    functions.sort(key=lambda item: (-item.ccn, item.file, item.start_line))
    return sorted(functions[:max_functions], key=lambda item: (item.file, item.start_line))


def measure_functions_isolated(
    sources: Mapping[str, str], *, max_functions: int, timeout_s: float, memory_mb: int = 512
) -> list[FunctionMetric]:
    """Ném `ChildFailed` khi hết giờ, hết bộ nhớ hoặc lizard hỏng trên bài này."""
    with IsolatedCalls(_measure_in_child, max_memory_mb=memory_mb) as child:
        return child.call(dict(sources), max_functions, timeout_s=timeout_s)


def _measure_in_child(sources: dict[str, str], max_functions: int) -> list[FunctionMetric]:
    return measure_functions(sources, max_functions=max_functions)


def _measure_file(name: str, text: str) -> list[FunctionMetric]:
    # lizard nghe theo comment trong file (`#lizard forgive`, `GENERATED CODE`…) nên bỏ chúng đi.
    code = Scan(text.encode("utf-8"), lambda: None).without_comments().decode("utf-8")
    return [
        FunctionMetric(
            file=name,
            name=item.name[:_MAX_NAME_CHARS],
            start_line=item.start_line,
            end_line=item.end_line,
            ccn=item.cyclomatic_complexity,
            nloc=item.nloc,
        )
        for item in lizard.analyze_file.analyze_source_code(name, code).function_list
    ]
