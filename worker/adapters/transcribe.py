"""Word-level voiceover transcription adapter using local faster-whisper."""

import json
import os
import pathlib
from typing import Any

from adapters.env import WorkerError
from adapters.transcript_utils import join_split_numbers, summarize_transcript


def load_whisper(
    model_size: str, device: str | None = None, cpu_threads: int | None = None
) -> Any:
    """Load a faster-whisper model, downloading it the first time."""
    try:
        from faster_whisper import WhisperModel  # type: ignore[import-not-found]
    except ImportError as exc:
        raise WorkerError(
            "NO_WHISPER",
            "faster-whisper isn't installed.",
            "Install it with `pip install faster-whisper` and verify with `shotbook doctor`.",
        ) from exc

    chosen_device = (device or os.environ.get("SHOTBOOK_WHISPER_DEVICE") or "cpu").strip() or "cpu"
    compute_type = "float16" if chosen_device == "cuda" else "int8"
    threads = cpu_threads if cpu_threads and cpu_threads > 0 else min(8, os.cpu_count() or 4)
    model_kwargs: dict[str, Any] = {"device": chosen_device, "compute_type": compute_type}
    if chosen_device == "cpu":
        model_kwargs["cpu_threads"] = threads
    return WhisperModel(model_size, **model_kwargs)


def transcribe_audio(
    audio_path: pathlib.Path,
    out_path: pathlib.Path,
    model_size: str = "base",
    language: str | None = None,
    device: str | None = None,
    cpu_threads: int | None = None,
) -> dict[str, Any]:
    """Run local faster-whisper with word timestamps and write TranscriptDocument JSON."""
    if not audio_path.is_file():
        raise WorkerError(
            "NO_AUDIO",
            f"Audio file not found: {audio_path}",
            "Provide audio/voice.mp3 or generate one with `shotbook tts`.",
        )

    model = load_whisper(model_size, device, cpu_threads)
    segments_iter, info = model.transcribe(
        str(audio_path),
        language=language,
        word_timestamps=True,
        vad_filter=True,
    )

    segments: list[dict[str, Any]] = []
    for seg in segments_iter:
        words = []
        for w in seg.words or []:
            token = (w.word or "").strip()
            if not token:
                continue
            words.append(
                {
                    "word": token,
                    "startSec": round(float(w.start), 3),
                    "endSec": round(float(w.end), 3),
                }
            )
        segments.append(
            {
                "startSec": round(float(seg.start), 3),
                "endSec": round(float(seg.end), 3),
                "text": (seg.text or "").strip(),
                "words": join_split_numbers(words),
            }
        )

    doc = {
        "language": getattr(info, "language", language or "en"),
        "durationSec": round(float(getattr(info, "duration", None) or 0.0), 3),
        "segments": segments,
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(doc, indent=2), encoding="utf8")

    summary = summarize_transcript(doc)
    return {
        "outFile": str(out_path),
        "language": doc["language"],
        "durationSec": doc["durationSec"],
        "wordCount": summary["wordCount"],
        "summary": summary,
    }
