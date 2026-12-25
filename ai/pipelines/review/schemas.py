"""JSON model trả về ở S5; khoá thừa và phần quá dài không làm hỏng cả lời gọi."""

from typing import Annotated

from pydantic import AfterValidator, BaseModel, BeforeValidator, ConfigDict, Field

_COMMENT_MAX_CHARS = 1000
_SUGGESTION_MAX_CHARS = 500
_MAX_CITATIONS = 5
_MAX_SUGGESTIONS = 5
_MAX_ITEMS = 50


_NullAsEmpty = BeforeValidator(lambda value: [] if value is None else value)
# pydantic đổi `true` thành 1; không có mức thì tiêu chí được chấm bị loại như mọi mức sai
_NotBoolean = BeforeValidator(lambda value: None if isinstance(value, bool) else value)


class _Out(BaseModel):
    model_config = ConfigDict(extra="ignore")


class CodeCitationOut(_Out):
    file: str
    line: int
    quote: str = ""  # thiếu thì trích dẫn không kiểm được và bị loại, không hỏng cả câu trả lời


class ReviewItemOut(_Out):
    code: str
    level: Annotated[int | None, _NotBoolean] = None
    comment: Annotated[str, AfterValidator(lambda text: text[:_COMMENT_MAX_CHARS])]
    citations: Annotated[
        list[CodeCitationOut],
        AfterValidator(lambda refs: refs[:_MAX_CITATIONS]),
        _NullAsEmpty,
    ] = []


class ReviewOutput(_Out):
    items: Annotated[list[ReviewItemOut], Field(max_length=_MAX_ITEMS)]
    suggestions: Annotated[
        list[Annotated[str, AfterValidator(lambda text: text[:_SUGGESTION_MAX_CHARS])]],
        AfterValidator(lambda texts: texts[:_MAX_SUGGESTIONS]),
        _NullAsEmpty,
    ] = []
