"""Word-level voiceover transcription adapter using local faster-whisper."""

import json
import pathlib
from typing import Any

from adapters.tts import WorkerError


def transcribe_audio(
    audio_path: pathlib.Path,
    out_path: pathlib.Path,
    model_size: str = "base",
    language: str | None = None,
) -> dict[str, Any]:
    """Run local faster-whisper with word timestamps and write TranscriptDocument JSON."""
    if not audio_path.is_file():
        raise WorkerError(
            "NO_AUDIO",
            f"Audio file not found: {audio_path}",
            "Provide audio/voice.mp3 or generate one with `shotbook tts`.",
        )

    try:
        from faster_whisper import WhisperModel  # type: ignore[import-not-found]
    except ImportError as exc:
        raise WorkerError(
            "NO_WHISPER",
            "faster-whisper isn't installed.",
            "Install it with `pip install faster-whisper` and verify with `shotbook doctor`.",
        ) from exc

    model = WhisperModel(model_size, device="cpu", compute_type="int8")
    segments_iter, info = model.transcribe(
        str(audio_path),
        language=language,
        word_timestamps=True,
        vad_filter=True,
    )

    segments: list[dict[str, Any]] = []
    word_count = 0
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
            word_count += 1
        segments.append(
            {
                "startSec": round(float(seg.start), 3),
                "endSec": round(float(seg.end), 3),
                "text": (seg.text or "").strip(),
                "words": words,
            }
        )

    doc = {
        "language": getattr(info, "language", language or "en"),
        "durationSec": round(float(getattr(info, "duration", None) or 0.0), 3),
        "segments": segments,
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(doc, indent=2), encoding="utf8")

    return {
        "outFile": str(out_path),
        "language": doc["language"],
        "durationSec": doc["durationSec"],
        "wordCount": word_count,
    }
