"""Shared environment loading and typed error class for Shotbook worker adapters."""

import os
import pathlib


class WorkerError(RuntimeError):
    def __init__(self, code: str, message: str, hint: str = "") -> None:
        super().__init__(message)
        self.code = code
        self.hint = hint


def _parse_env_value(raw_val: str) -> str:
    val = raw_val.strip()
    if len(val) >= 2 and val[0] == val[-1] and val[0] in ('"', "'"):
        return val[1:-1]
    if "#" in val:
        val = val.split("#", 1)[0].strip()
    return val


def load_env_key_with_source(
    key: str,
    search_roots: list[pathlib.Path] | None = None,
) -> tuple[str, str]:
    """Return `(value, source)` where source is `'env'`, `'dotenv'`, or `''`."""
    val = os.environ.get(key, "").strip()
    if val:
        return val, "env"

    roots = search_roots or [
        pathlib.Path.cwd(),
        pathlib.Path(__file__).resolve().parent.parent.parent,
    ]
    for base in roots:
        env_file = base / ".env"
        if not env_file.is_file():
            continue
        for raw_line in env_file.read_text(encoding="utf8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            if k.strip() == key:
                cleaned = _parse_env_value(v)
                if cleaned:
                    return cleaned, "dotenv"
    return "", ""


def load_env_key(key: str, search_roots: list[pathlib.Path] | None = None) -> str:
    """Return an API key from process environment or nearest `.env` file, else empty string."""
    val, _ = load_env_key_with_source(key, search_roots)
    return val
