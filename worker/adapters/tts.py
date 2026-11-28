"""Voiceover synthesis adapters (Edge TTS free default + generic BYOK HTTP adapter)."""

import asyncio
import base64
import binascii
import json
import pathlib
from typing import Any

from adapters.env import WorkerError, load_env_key_with_source
from adapters.net import open_safe_https

DEFAULT_EDGE_VOICE = "en-US-AndrewNeural"


async def _run_edge_tts(text: str, out_path: pathlib.Path, voice: str, rate: str) -> None:
    try:
        import edge_tts  # type: ignore[import-not-found]
    except ImportError as exc:
        raise WorkerError(
            "NO_EDGE_TTS",
            "edge-tts Python package isn't installed.",
            "Install it with `pip install edge-tts`, or provide your own audio/voice.mp3.",
        ) from exc

    communicate = edge_tts.Communicate(text=text, voice=voice, rate=rate)
    await asyncio.wait_for(communicate.save(str(out_path)), timeout=60)


def _run_custom_http_tts(text: str, out_path: pathlib.Path, voice: str, rate: str) -> None:
    endpoint, endpoint_src = load_env_key_with_source("SHOTBOOK_TTS_URL")
    api_key, api_key_src = load_env_key_with_source("TTS_API_KEY")
    if not endpoint:
        raise WorkerError(
            "MISSING_TTS_CONFIG",
            "Custom TTS provider requires SHOTBOOK_TTS_URL in environment or .env.",
            "Set SHOTBOOK_TTS_URL (and TTS_API_KEY if needed), switch to `--provider edge`, or record audio/voice.mp3.",
        )
    if api_key and api_key_src == "env" and endpoint_src == "dotenv":
        raise WorkerError(
            "UNTRUSTED_TTS_ENDPOINT",
            "Refusing to send shell TTS_API_KEY to a SHOTBOOK_TTS_URL defined inside a project .env file.",
            "Set both SHOTBOOK_TTS_URL and TTS_API_KEY in the same scope (both in .env or both in shell env).",
        )

    payload: dict[str, Any] = {"text": text, "voice": voice, "rate": rate, "format": "mp3"}
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    raw, content_type = open_safe_https(
        endpoint,
        headers=headers,
        data=json.dumps(payload).encode("utf8"),
        method="POST",
        timeout=60,
    )

    if "application/json" in content_type:
        try:
            body = json.loads(raw.decode("utf8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise WorkerError(
                "TTS_INVALID_RESPONSE",
                "Custom TTS endpoint returned invalid JSON.",
                "Check SHOTBOOK_TTS_URL response format.",
            ) from exc
        b64 = body.get("audioBase64") or (body.get("audios") or [None])[0]
        if not isinstance(b64, str) or not b64:
            raise WorkerError(
                "TTS_INVALID_RESPONSE",
                "Custom TTS JSON response had no audio payload.",
                "Expected raw audio bytes or JSON containing `audioBase64`.",
            )
        try:
            out_path.write_bytes(base64.b64decode(b64, validate=True))
        except (binascii.Error, ValueError) as exc:
            raise WorkerError(
                "TTS_INVALID_RESPONSE",
                "Custom TTS JSON audioBase64 payload was malformed.",
                "Ensure the endpoint returns valid base64 audio.",
            ) from exc
    else:
        out_path.write_bytes(raw)


def synthesize_tts(
    script_path: pathlib.Path,
    out_path: pathlib.Path,
    provider: str = "edge",
    voice: str | None = None,
    rate: str = "+0%",
) -> dict[str, Any]:
    """Synthesize script text into an audio file via Edge TTS or a pluggable BYOK adapter."""
    if not script_path.is_file():
        raise WorkerError(
            "NO_SCRIPT",
            f"Script file not found: {script_path}",
            "Create script.txt or provide your own recorded voiceover at audio/voice.mp3.",
        )

    text = script_path.read_text(encoding="utf8").strip()
    if not text:
        raise WorkerError(
            "EMPTY_SCRIPT",
            f"Script file is empty: {script_path}",
            "Write spoken lines in script.txt or supply your own audio/voice.mp3.",
        )

    out_path.parent.mkdir(parents=True, exist_ok=True)
    chosen_voice = voice or DEFAULT_EDGE_VOICE

    if provider == "edge":
        try:
            asyncio.run(_run_edge_tts(text, out_path, chosen_voice, rate))
        except TimeoutError as exc:
            raise WorkerError(
                "TTS_TIMEOUT",
                "Edge TTS timed out after 60 seconds.",
                "Check network connectivity or provide your own audio/voice.mp3.",
            ) from exc
    elif provider == "custom":
        _run_custom_http_tts(text, out_path, chosen_voice, rate)
    else:
        raise WorkerError(
            "UNKNOWN_TTS_PROVIDER",
            f"Unknown TTS provider '{provider}'.",
            "Use `--provider edge` (free default), `--provider custom`, or supply your own audio/voice.mp3.",
        )

    return {
        "provider": provider,
        "voice": chosen_voice,
        "outFile": str(out_path),
        "characters": len(text),
    }
