"""Commercial-safe stock visual fetcher: Pexels -> Wikimedia Commons -> AI prompt handoff."""

import datetime as dt
import hashlib
import json
import os
import pathlib
import re
import tempfile
import urllib.parse
from typing import Any

from adapters.env import WorkerError, load_env_key
from adapters.net import open_safe_https, validate_public_https_url  # noqa: F401

USER_AGENT = "ShotbookStock/0.1 (https://github.com/HustleBuddy/ShotBook)"
SAFE_MIMES = {"image/jpeg", "image/png", "image/webp"}
EXT_BY_MIME = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}

_NEGATIVE_LICENSE_RE = re.compile(
    r"(?:\bnc\b|\bnd\b|non[- ]?commercial|no[- ]?derivatives|\bnot\s+(?:cc0|cc|public\s+domain)\b)",
    re.I,
)
_ALLOWED_LICENSE_RE = re.compile(
    r"^(?:cc0(?:\s|$|\b)|public\s+domain(?:\s|$|\b)|pd(?:\s|$|\b)|cc[- ]by(?:[- ]sa)?(?:\s+[0-9.]+)?(?:\s|$|\(|,))",
    re.I,
)


def slugify(text: str, max_len: int = 44) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9]+", "_", text.strip().lower()).strip("_")
    return (cleaned[:max_len].rstrip("_")) or "stock_asset"


def is_commercial_license_safe(license_name: str) -> bool:
    """Allow CC0, Public Domain, CC BY, and CC BY-SA; reject NC/ND/negated/unknown licenses."""
    norm = re.sub(r"\s+", " ", license_name.strip())
    if not norm:
        return False
    if _NEGATIVE_LICENSE_RE.search(norm):
        return False
    return bool(_ALLOWED_LICENSE_RE.match(norm))


def _is_valid_raster_image(raw: bytes, ext: str) -> bool:
    if ext == ".jpg":
        return raw.startswith(b"\xff\xd8\xff")
    if ext == ".png":
        return raw.startswith(b"\x89PNG\r\n\x1a\n")
    if ext == ".webp":
        return len(raw) >= 12 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP"
    return False


def _search_pexels(query: str, orientation: str, api_key: str) -> dict[str, Any] | None:
    params = urllib.parse.urlencode({"query": query, "orientation": orientation, "per_page": 5})
    raw, _ = open_safe_https(
        f"https://api.pexels.com/v1/search?{params}",
        headers={"Authorization": api_key, "User-Agent": USER_AGENT},
        timeout=20,
    )
    try:
        payload = json.loads(raw.decode("utf8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise WorkerError("INVALID_PROVIDER_RESPONSE", "Pexels returned malformed JSON.") from exc

    for photo in payload.get("photos", []):
        src = (photo.get("src") or {}).get("large2x") or (photo.get("src") or {}).get("original")
        if not src:
            continue
        return {
            "provider": "pexels",
            "url": src,
            "ext": ".jpg",
            "license": "Pexels License",
            "author": photo.get("photographer", "Pexels contributor"),
            "sourceUrl": photo.get("url", src),
        }
    return None


def _search_wikimedia(query: str) -> dict[str, Any] | None:
    params = urllib.parse.urlencode(
        {
            "action": "query",
            "format": "json",
            "generator": "search",
            "gsrnamespace": "6",
            "gsrsearch": query,
            "gsrlimit": "10",
            "prop": "imageinfo",
            "iiprop": "url|mime|size|extmetadata",
        }
    )
    try:
        raw, _ = open_safe_https(
            f"https://commons.wikimedia.org/w/api.php?{params}",
            headers={"User-Agent": USER_AGENT},
            timeout=20,
        )
        payload = json.loads(raw.decode("utf8"))
    except (WorkerError, UnicodeDecodeError, json.JSONDecodeError):
        return None

    pages = (payload.get("query") or {}).get("pages", {})
    for page in pages.values():
        infos = page.get("imageinfo") or []
        if not infos:
            continue
        info = infos[0]
        mime = info.get("mime", "")
        width = int(info.get("width") or 0)
        if mime not in SAFE_MIMES or width < 1000:
            continue
        meta = info.get("extmetadata") or {}
        lic = str((meta.get("LicenseShortName") or {}).get("value") or "")
        if not is_commercial_license_safe(lic):
            continue
        return {
            "provider": "wikimedia",
            "url": info["url"],
            "ext": EXT_BY_MIME[mime],
            "license": lic,
            "author": re.sub(r"<[^>]+>", "", str((meta.get("Artist") or {}).get("value") or "Wikimedia")),
            "sourceUrl": info.get("descriptionurl", info["url"]),
        }
    return None


def _unique_dest(out_dir: pathlib.Path, query: str, url: str, ext: str) -> pathlib.Path:
    stem = slugify(query)
    candidate = out_dir / f"{stem}{ext}"
    if not candidate.exists():
        return candidate
    digest = hashlib.sha256(f"{query}:{url}".encode("utf8")).hexdigest()[:8]
    return out_dir / f"{stem}_{digest}{ext}"


def _append_manifest(out_dir: pathlib.Path, entry: dict[str, Any]) -> None:
    manifest_path = out_dir / "stock_manifest.json"
    existing: list[dict[str, Any]] = []
    if manifest_path.is_file():
        loaded = json.loads(manifest_path.read_text(encoding="utf8"))
        if isinstance(loaded, list):
            existing = loaded
    existing.append(entry)

    tmp = tempfile.NamedTemporaryFile(
        mode="w", dir=str(out_dir), suffix=".tmp", encoding="utf8", delete=False
    )
    tmp_path = pathlib.Path(tmp.name)
    try:
        tmp.write(json.dumps(existing, indent=2))
        tmp.close()
        os.replace(tmp_path, manifest_path)
    finally:
        tmp_path.unlink(missing_ok=True)


def fetch_stock_asset(
    query: str,
    out_dir: pathlib.Path,
    orientation: str = "landscape",
) -> dict[str, Any]:
    """Fetch a commercial-safe visual from Pexels or Wikimedia, or return an AI prompt handoff."""
    out_dir.mkdir(parents=True, exist_ok=True)
    pexels_key = load_env_key("PEXELS_API_KEY")

    hit = _search_pexels(query, orientation, pexels_key) if pexels_key else None
    if hit is None:
        hit = _search_wikimedia(query)

    if hit is not None:
        raw, _ = open_safe_https(hit["url"], headers={"User-Agent": USER_AGENT}, timeout=30)
        if not _is_valid_raster_image(raw, hit["ext"]):
            raise WorkerError(
                "INVALID_IMAGE_DOWNLOAD",
                f"Downloaded asset from {hit['provider']} was not a valid {hit['ext']} image.",
                "Retry the search or try a more specific query.",
            )
        dest = _unique_dest(out_dir, query, hit["url"], hit["ext"])
        dest.write_bytes(raw)
        _append_manifest(
            out_dir,
            {
                "query": query,
                "provider": hit["provider"],
                "file": dest.name,
                "license": hit["license"],
                "author": hit["author"],
                "sourceUrl": hit["sourceUrl"],
                "createdAt": dt.datetime.now(dt.timezone.utc).isoformat(),
            },
        )
        return {
            "status": "downloaded",
            "provider": hit["provider"],
            "file": str(dest),
            "license": hit["license"],
        }

    prompt = (
        f"Clean high-resolution editorial visual of {query}, "
        f"{orientation} composition, crisp lighting, zero embedded text or watermarks."
    )
    return {
        "status": "needs_ai_generation",
        "provider": "none",
        "prompt": prompt,
    }
