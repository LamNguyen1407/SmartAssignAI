"""Đọc C++: include, từ khoá và định danh, định nghĩa hàm. Không chạy, không khai triển macro."""

import time
from collections.abc import Callable, Collection, Iterator
from dataclasses import dataclass

import tree_sitter_cpp
from tree_sitter import Language, Node, Parser, Point, Tree

from cpp.scan import Include, Scan

ANALYSIS_BUDGET_S = 1.0

_LANGUAGE = Language(tree_sitter_cpp.language())
_READ_BYTES = 4096


class AnalysisTimeout(Exception):
    """File không phân tích xong trong hạn."""


@dataclass(frozen=True)
class Symbol:
    name: str
    line: int
    # Hàm định nghĩa ngay trong thân class/struct: declarator không mang tên class.
    in_class: bool = False


class CppSource:
    def __init__(self, data: bytes, checkpoint: Callable[[], None]) -> None:
        self._scan = Scan(data, checkpoint)
        root = _parse(self._scan.code, checkpoint).root_node
        self.has_error: bool = root.has_error
        self._functions: list[Node] = []
        for node in _walk(root):
            checkpoint()
            if node.type == "function_definition":
                declarators = node.children_by_field_name("declarator")
                self._functions += [_declared_name(declarator) for declarator in declarators]

    def includes(self) -> list[Include]:
        return self._scan.includes()

    def function_definitions(self) -> list[Symbol]:
        return [
            Symbol(
                _text(node),
                self._scan.code_line(node.start_byte),
                in_class=node.type == "field_identifier",
            )
            for node in self._functions
        ]

    def identifiers(self, names: Collection[str]) -> list[Symbol]:
        """Mọi token nguyên vẹn ngoài comment, chuỗi, kể cả từ khoá và thân `#define`."""
        return [Symbol(word, line) for word, line in self._scan.word_lines(names)]

    def words(self) -> frozenset[str]:
        """Mọi token mà `identifiers` tra được; dùng khi phải so theo mẫu."""
        return self._scan.words()


def parse_cpp(
    data: bytes,
    *,
    budget_s: float = ANALYSIS_BUDGET_S,
    clock: Callable[[], float] = time.monotonic,
) -> CppSource:
    """Ném `AnalysisTimeout` khi quá `budget_s`: file là của sinh viên, có thể cố ý làm treo."""
    deadline = clock() + budget_s

    def checkpoint() -> None:
        if clock() >= deadline:
            raise AnalysisTimeout

    return CppSource(data, checkpoint)


def _parse(code: bytes, checkpoint: Callable[[], None]) -> Tree:
    """Phục hồi lỗi của tree-sitter có ca bậc hai (`[[a` lặp lại: hơn 30 giây, 12 GB).

    Bản 0.27.0 chỉ gọi `progress_callback` khi nguồn là hàm đọc, và ném ValueError khi bị dừng.
    """
    timeout: AnalysisTimeout | None = None

    def read(offset: int, _: Point) -> bytes:
        return code[offset : offset + _READ_BYTES]

    def stop(_offset: int, _has_error: bool) -> bool:
        nonlocal timeout
        try:
            checkpoint()
        except AnalysisTimeout as exc:
            timeout = exc
        return timeout is not None

    try:
        return Parser(_LANGUAGE).parse(read, progress_callback=stop)
    except ValueError:
        if timeout is not None:
            raise timeout from None
        raise


def _walk(root: Node) -> Iterator[Node]:
    """Duyệt theo thứ tự trong file bằng con trỏ cây: không đệ quy, tuyến tính."""
    cursor = root.walk()
    while True:
        if (node := cursor.node) is not None:
            yield node
        if cursor.goto_first_child():
            continue
        while not cursor.goto_next_sibling():
            if not cursor.goto_parent():
                return


def _declared_name(declarator: Node) -> Node:
    """Bỏ các lớp con trỏ, tham chiếu, ngoặc, tham số để tới tên hàm."""
    node = declarator
    while node.type.endswith("_declarator"):
        inner = node.child_by_field_name("declarator")
        if inner is None:
            # `parenthesized_declarator`, `reference_declarator` không đặt tên field cho node con.
            nested = [child for child in node.named_children if child.type != "comment"]
            if not nested:
                break
            inner = nested[-1]
        node = inner
    return node


def _text(node: Node) -> str:
    return (node.text or b"").decode("utf-8", errors="replace")
