from urllib.parse import urlsplit


def require_http_url(value: str) -> str:
    """Return ``value`` stripped if it is an absolute http(s) URL, else raise ``ValueError``."""
    cleaned = value.strip()
    parts = urlsplit(cleaned)
    if parts.scheme.lower() not in ("http", "https") or not parts.netloc:
        raise ValueError("URL must be an absolute http or https URL")
    if any(ord(ch) < 0x20 or ch.isspace() for ch in cleaned):
        raise ValueError("URL must not contain whitespace or control characters")
    return cleaned
