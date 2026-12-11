import math


def estimate_tokens(text: str, chars_per_token: float) -> int:
    """Ước lượng tất định, không cần mạng (B7)."""
    return math.ceil(len(text) / chars_per_token)
