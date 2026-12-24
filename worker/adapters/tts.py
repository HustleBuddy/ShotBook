"""Voiceover synthesis adapters: free Edge TTS, Sarvam, and a generic BYOK HTTP endpoint."""

import asyncio
import base64
import binascii
import json
import pathlib
import subprocess
from typing import Any

from adapters.env import WorkerError, load_env_key_with_source
from adapters.net import HttpError, open_safe_https
from adapters.transcript_utils import build_script_aligned_transcript, summarize_transcript

DEFAULT_EDGE_VOICE = "en-US-AndrewNeural"

SARVAM_URL = "https://api.sarvam.ai/text-to-speech"
SARVAM_MAX_CHARS = 2500


def _probe_audio_duration_optional(audio_path: pathlib.Path) -> float | None:
    try:
        proc = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(audio_path),
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode == 0:
            val = float(proc.stdout.strip())
            if val > 0:
                return round(val, 3)
    except Exception:
        pass
    return None


def _derive_language_from_voice(voice: str) -> str:
    prefix = voice.split("-", 1)[0].strip().lower()
    return prefix if len(prefix) in (2, 3) else "en"


async def _run_edge_tts(
    text: str,
    out_path: pathlib.Path,
    voice: str,
    rate: str,
) -> list[dict[str, Any]]:
    try:
        import edge_tts  # type: ignore[import-not-found]
    except ImportError as exc:
        raise WorkerError(
            "NO_EDGE_TTS",
            "edge-tts Python package isn't installed.",
            "Install it with `pip install edge-tts`, or provide your own audio/voice.mp3.",
        ) from exc

    communicate = edge_tts.Communicate(
        text=text,
        voice=voice,
        rate=rate,
        boundary="WordBoundary",
    )
    boundaries: list[dict[str, Any]] = []
    tmp_path = out_path.with_suffix(f"{out_path.suffix}.part")

    async def _stream_all() -> None:
        with tmp_path.open("wb") as fh:
            async for chunk in communicate.stream():
                ctype = chunk.get("type")
                if ctype == "audio":
                    data = chunk.get("data")
                    if data:
                        fh.write(data)
                elif ctype == "WordBoundary":
                    offset_ticks = float(chunk.get("offset", 0))
                    dur_ticks = float(chunk.get("duration", 0))
                    start_sec = offset_ticks / 10_000_000.0
                    end_sec = (offset_ticks + dur_ticks) / 10_000_000.0
                    word_txt = str(chunk.get("text", "")).strip()
                    if word_txt:
                        boundaries.append(
                            {
                                "word": word_txt,
                                "startSec": round(start_sec, 3),
                                "endSec": round(max(start_sec + 0.02, end_sec), 3),
                            }
                        )

    try:
        await asyncio.wait_for(_stream_all(), timeout=60)
        tmp_path.replace(out_path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise
    return boundaries


def _decode_audio(payload: Any, source: str) -> bytes:
    if not isinstance(payload, str) or not payload:
        raise WorkerError(
            "TTS_INVALID_RESPONSE",
            f"{source} returned no audio.",
            "Try again. If it keeps happening, check the voice and model settings.",
        )
    try:
        return base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise WorkerError(
            "TTS_INVALID_RESPONSE",
            f"{source} returned audio that couldn't be decoded.",
            "Ensure the endpoint returns valid base64 audio.",
        ) from exc


def run_sarvam_tts(
    text: str,
    out_path: pathlib.Path,
    voice: str | None = None,
    pace: float = 1.0,
    model: str | None = None,
    language: str | None = None,
    temperature: float | None = None,
    codec: str = "wav",
) -> None:
    """Speak `text` with Sarvam's Bulbul models. Settings left out use Sarvam's own defaults."""
    api_key, _ = load_env_key_with_source("SARVAM_API_KEY")
    if not api_key:
        raise WorkerError(
            "MISSING_SARVAM_KEY",
            "Sarvam needs an API key, and SARVAM_API_KEY isn't set.",
            "Set SARVAM_API_KEY in your shell or the project's .env, or use a free `edge` voice.",
        )
    if len(text) > SARVAM_MAX_CHARS:
        raise WorkerError(
            "TTS_TEXT_TOO_LONG",
            f"Sarvam takes {SARVAM_MAX_CHARS} characters at a time, and this text has {len(text)}.",
            "Split it into lines in story.json.",
        )
    payload: dict[str, Any] = {
        "text": text,
        "language_code": language or "en-IN",
        "pace": pace,
        "speech_sample_rate": 24000,
        "output_audio_codec": codec,
    }
    if voice:
        payload["speaker"] = voice
    if model:
        payload["model"] = model
    if temperature is not None:
        payload["temperature"] = temperature
    try:
        raw, _ = open_safe_https(
            SARVAM_URL,
            headers={"Content-Type": "application/json", "api-subscription-key": api_key},
            data=json.dumps(payload).encode("utf8"),
            method="POST",
            timeout=90,
        )
    except HttpError as exc:
        raise _explain_sarvam_error(exc) from exc
    try:
        audios = json.loads(raw.decode("utf8")).get("audios") or [None]
    except (UnicodeDecodeError, json.JSONDecodeError, AttributeError) as exc:
        raise WorkerError(
            "TTS_INVALID_RESPONSE", "Sarvam returned a reply that isn't JSON.", "Try again."
        ) from exc
    out_path.write_bytes(_decode_audio(audios[0], "Sarvam"))


def _explain_sarvam_error(exc: HttpError) -> WorkerError:
    try:
        detail = str(json.loads(exc.body.decode("utf8"))["error"]["message"])
    except (UnicodeDecodeError, json.JSONDecodeError, KeyError, TypeError):
        detail = ""
    hints = {
        401: "Check that SARVAM_API_KEY is correct.",
        402: "Your Sarvam account is out of credits. Finished lines are cached.",
        403: "Check that SARVAM_API_KEY is correct.",
        429: "Too many requests or out of quota. Wait a minute and run it again.",
    }
    return WorkerError(
        "SARVAM_ERROR",
        f"Sarvam refused the request (HTTP {exc.status}){f': {detail[:300]}' if detail else '.'}",
        hints.get(exc.status, "Check `voice`, `model`, and `language`. Voices belong to one model."),
    )


def _run_custom_http_tts(
    text: str,
    out_path: pathlib.Path,
    voice: str,
    rate: str,
    model: str | None = None,
    language: str | None = None,
) -> None:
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
    if model:
        payload["model"] = model
    if language:
        payload["language"] = language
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
        out_path.write_bytes(_decode_audio(b64, "The custom TTS endpoint"))
    else:
        out_path.write_bytes(raw)


def run_edge_tts(
    text: str, out_path: pathlib.Path, voice: str, rate: str
) -> list[dict[str, Any]]:
    try:
        return asyncio.run(_run_edge_tts(text, out_path, voice, rate))
    except TimeoutError as exc:
        raise WorkerError(
            "TTS_TIMEOUT",
            "Edge TTS timed out after 60 seconds.",
            "Check network connectivity or provide your own audio/voice.mp3.",
        ) from exc


def speak_clip(text: str, voice: dict[str, Any], out_path: pathlib.Path) -> list[dict[str, Any]]:
    """Speak one story line with its speaker's settings. Only Edge returns word timings."""
    pace = float(voice.get("pace") or 1.0)
    rate = f"{round((pace - 1) * 100):+d}%"
    provider = voice.get("provider", "edge")
    if provider == "sarvam":
        run_sarvam_tts(
            text,
            out_path,
            voice=voice.get("voice"),
            pace=pace,
            model=voice.get("model"),
            language=voice.get("language"),
            temperature=voice.get("temperature"),
        )
        return []
    if provider == "custom":
        _run_custom_http_tts(
            text,
            out_path,
            voice.get("voice") or "",
            rate,
            model=voice.get("model"),
            language=voice.get("language"),
        )
        return []
    return run_edge_tts(text, out_path, voice.get("voice") or DEFAULT_EDGE_VOICE, rate)


def _pace_from_rate(rate: str) -> float:
    try:
        return max(0.5, min(2.0, 1 + float(rate.strip().rstrip("%")) / 100))
    except ValueError as exc:
        raise WorkerError(
            "INVALID_RATE", f"Couldn't read the rate {rate!r}.", 'Use a percentage like "+5%".'
        ) from exc


def synthesize_tts(
    script_path: pathlib.Path,
    out_path: pathlib.Path,
    provider: str = "edge",
    voice: str | None = None,
    rate: str = "+0%",
    words_out_path: pathlib.Path | None = None,
    model: str | None = None,
    language: str | None = None,
) -> dict[str, Any]:
    """Synthesize script text into audio (and native WordBoundary words.json for Edge TTS)."""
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
    chosen_voice = voice or ("default" if provider == "sarvam" else DEFAULT_EDGE_VOICE)
    boundaries: list[dict[str, Any]] = []

    if provider == "edge":
        boundaries = run_edge_tts(text, out_path, chosen_voice, rate)
    elif provider == "sarvam":
        run_sarvam_tts(
            text,
            out_path,
            voice=voice,
            pace=_pace_from_rate(rate),
            model=model,
            language=language,
            codec="wav" if out_path.suffix.lower() == ".wav" else "mp3",
        )
    elif provider == "custom":
        _run_custom_http_tts(text, out_path, chosen_voice, rate, model, language)
    else:
        raise WorkerError(
            "UNKNOWN_TTS_PROVIDER",
            f"Unknown TTS provider '{provider}'.",
            "Use `--provider edge` (free default), `sarvam`, or `custom`, or supply your own audio/voice.mp3.",
        )

    result: dict[str, Any] = {
        "provider": provider,
        "voice": chosen_voice,
        "outFile": str(out_path),
        "characters": len(text),
    }

    if words_out_path is not None and boundaries:
        probed_dur = _probe_audio_duration_optional(out_path)
        transcript = build_script_aligned_transcript(
            text,
            boundaries,
            duration_sec=probed_dur,
            language=_derive_language_from_voice(chosen_voice),
        )
        words_out_path.parent.mkdir(parents=True, exist_ok=True)
        words_out_path.write_text(json.dumps(transcript, indent=2), encoding="utf8")
        summary = summarize_transcript(transcript)
        result.update(
            {
                "wordsFile": str(words_out_path),
                "wordCount": summary["wordCount"],
                "durationSec": summary["durationSec"],
                "summary": summary,
            }
        )

    return result
