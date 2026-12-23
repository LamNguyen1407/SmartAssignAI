"""Chuỗi đầu vào embedding bất đối xứng của `gemini-embedding-2` (M2a-4).

Model không nhận `task_type`; tác vụ nằm trong văn bản: https://aistudio.google.com/docs/embeddings
"""

QUERY_PREFIX = "task: search result | query: "


def document_embedding_text(context_note: str, text: str) -> str:
    return f"title: {context_note.strip() or 'none'} | text: {text}"


def query_embedding_text(query: str) -> str:
    return QUERY_PREFIX + " ".join(query.split())
