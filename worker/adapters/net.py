"""SSRF-safe HTTPS validation and bounded download helpers for Shotbook worker adapters."""

import ipaddress
import socket
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from adapters.env import WorkerError

MAX_RESPONSE_BYTES = 25 * 1024 * 1024
BLOCKED_HOST_SUFFIXES = (".local", ".internal", ".localhost")


class HttpError(WorkerError):
    """An HTTP error reply, with the start of its body so callers can explain it."""

    status: int = 0
    body: bytes = b""


def _is_disallowed_ip(ip_str: str) -> bool:
    addr = ipaddress.ip_address(ip_str)
    return (
        addr.is_private
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_reserved
        or addr.is_multicast
        or addr.is_unspecified
    )


def validate_public_https_url(url: str, resolve_dns: bool = False) -> str:
    """Validate that `url` targets a public HTTPS host (rejecting schemes/private IPs/localhost)."""
    parsed = urllib.parse.urlparse(url.strip())
    if parsed.scheme.lower() != "https" or not parsed.hostname:
        raise WorkerError(
            "UNSAFE_URL",
            f"Refusing non-HTTPS or malformed URL: {url}",
            "Only public https:// URLs are permitted.",
        )
    if parsed.username or parsed.password:
        raise WorkerError(
            "UNSAFE_URL",
            "Refusing URL with embedded credentials.",
            "Pass credentials via Authorization headers instead of URL userinfo.",
        )

    host = parsed.hostname.lower().rstrip(".")
    if host == "localhost" or any(host.endswith(suf) for suf in BLOCKED_HOST_SUFFIXES):
        raise WorkerError(
            "UNSAFE_URL",
            f"Refusing local/internal hostname: {host}",
            "Target must be a public HTTPS host.",
        )

    try:
        if _is_disallowed_ip(host):
            raise WorkerError(
                "UNSAFE_URL",
                f"Refusing private/loopback IP address: {host}",
                "Target must be a public IP/domain.",
            )
    except ValueError:
        if resolve_dns:
            port = parsed.port or 443
            try:
                infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
            except OSError as exc:
                raise WorkerError(
                    "DNS_RESOLUTION_FAILED",
                    f"Couldn't resolve hostname {host}.",
                    "Check network connectivity and target hostname.",
                ) from exc
            for _, _, _, _, sockaddr in infos:
                ip = sockaddr[0]
                if _is_disallowed_ip(ip):
                    raise WorkerError(
                        "UNSAFE_URL",
                        f"Hostname {host} resolved to private/non-public IP {ip}.",
                        "Refusing connection to internal network address.",
                    )
    return url


class _SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(
        self,
        req: urllib.request.Request,
        fp: Any,
        code: int,
        msg: str,
        headers: Any,
        newurl: str,
    ) -> urllib.request.Request | None:
        validate_public_https_url(newurl, resolve_dns=True)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def open_safe_https(
    url: str,
    *,
    headers: dict[str, str] | None = None,
    data: bytes | None = None,
    method: str = "GET",
    timeout: int = 30,
    max_bytes: int = MAX_RESPONSE_BYTES,
) -> tuple[bytes, str]:
    """Perform a DNS-checked HTTPS request with redirect validation and strict size cap."""
    validate_public_https_url(url, resolve_dns=True)
    req = urllib.request.Request(url, data=data, headers=headers or {}, method=method)
    opener = urllib.request.build_opener(_SafeRedirectHandler())

    try:
        with opener.open(req, timeout=timeout) as resp:
            content_type = str(resp.headers.get("Content-Type", ""))
            chunks: list[bytes] = []
            total = 0
            while True:
                chunk = resp.read(65536)
                if not chunk:
                    break
                total += len(chunk)
                if total > max_bytes:
                    raise WorkerError(
                        "RESPONSE_TOO_LARGE",
                        f"Remote response exceeded {max_bytes // (1024 * 1024)} MB limit.",
                        "Choose a smaller media asset or raise limit explicitly.",
                    )
                chunks.append(chunk)
            return b"".join(chunks), content_type
    except urllib.error.HTTPError as exc:
        err = HttpError(
            "HTTP_ERROR",
            f"Remote server returned HTTP {exc.code} for {urllib.parse.urlparse(url).hostname}.",
            "Verify API credentials, query parameters, and endpoint availability.",
        )
        err.status = exc.code
        err.body = exc.read(4096)
        raise err from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise WorkerError(
            "NETWORK_ERROR",
            f"Network request failed: {exc}",
            "Check internet connectivity and retry.",
        ) from exc
