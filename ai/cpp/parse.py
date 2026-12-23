"""Đọc C++ bằng tree-sitter: include, định nghĩa hàm, định danh. Không chạy, không tiền xử lý."""

from collections.abc import Collection, Iterator
from dataclasses import dataclass

import tree_sitter_cpp
from tree_sitter import Language, Node, Parser

_LANGUAGE = Language(tree_sitter_cpp.language())
_IDENTIFIER_TYPES = frozenset(
    {"identifier", "field_identifier", "type_identifier", "namespace_identifier"}
)


@dataclass(frozen=True)
class Include:
    path: str
    line: int
    system: bool


@dataclass(frozen=True)
class Symbol:
    name: str
    line: int
    # Hàm định nghĩa ngay trong thân class/struct: declarator không mang tên class.
    in_class: bool = False


class CppSource:
    def __init__(self, root: Node) -> None:
        self.has_error: bool = root.has_error
        self._include_paths: list[Node] = []
        self._functions: list[Node] = []
        self._identifiers: list[Node] = []
        for node in _walk(root):
            if node.type in _IDENTIFIER_TYPES:
                self._identifiers.append(node)
            elif node.type == "preproc_include":
                self._include_paths += node.children_by_field_name("path")
            elif node.type == "function_definition":
                declarators = node.children_by_field_name("declarator")
                self._functions += [_declared_name(declarator) for declarator in declarators]

    def includes(self) -> list[Include]:
        return [
            Include(_text(node), _line(node), node.type == "system_lib_string")
            for node in self._include_paths
        ]

    def function_definitions(self) -> list[Symbol]:
        return [
            Symbol(_text(node), _line(node), in_class=node.type == "field_identifier")
            for node in self._functions
        ]

    def identifiers(self, names: Collection[str]) -> list[Symbol]:
        return [
            Symbol(text, _line(node))
            for node in self._identifiers
            if (text := _text(node)) in names
        ]


def parse_cpp(data: bytes) -> CppSource:
    return CppSource(Parser(_LANGUAGE).parse(data).root_node)


def _walk(root: Node) -> Iterator[Node]:
    """Duyệt theo thứ tự trong file bằng con trỏ cây: không đệ quy, tuyến tính.

    `QueryCursor` chạy bậc hai với cây rất sâu hoặc rất nhiều node lỗi, mà file là của sinh viên.
    """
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


def _line(node: Node) -> int:
    return node.start_point.row + 1
