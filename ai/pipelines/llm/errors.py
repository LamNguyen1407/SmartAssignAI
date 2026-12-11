class ProviderError(Exception):
    """Lỗi từ nhà cung cấp LLM/embedding; `retryable` quyết định job có được thử lại."""

    def __init__(
        self, provider: str, code: str, *, retryable: bool, status: int | None = None
    ) -> None:
        super().__init__(provider, code, status)
        self.provider = provider
        self.code = code
        self.retryable = retryable
        self.status = status
