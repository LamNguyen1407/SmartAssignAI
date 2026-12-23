from pipelines.retrieval.embedding_text import document_embedding_text, query_embedding_text


def test_document_text_format() -> None:
    note = "KTLT · Trạm sạc · phiên bản 1 · 3.2. Tính tiền"
    assert document_embedding_text(note, "abc") == f"title: {note} | text: abc"
    assert document_embedding_text("  ", "abc") == "title: none | text: abc"


def test_query_text_format() -> None:
    assert query_embedding_text("  phí \n chiếm chỗ ") == (
        "task: search result | query: phí chiếm chỗ"
    )
