"""Build one voice track and its line timings from a checked story.json."""

import array
import hashlib
import json
import math
import pathlib
import subprocess
import tempfile
import wave
from typing import Any

from adapters.env import WorkerError, load_env_key_with_source
from adapters.tighten import compute_keep_segments, shift_timestamp
from adapters.transcript_utils import (
    build_script_aligned_transcript,
    normalize_word_token,
    summarize_transcript,
)
from adapters.tts import speak_clip

RATE = 24000
FRAME = RATE // 100  # 10 ms
# Every clip is levelled to this before mixing, so quiet and loud voices match
SPEECH_RMS = 0.08
KEEP_BEFORE_SEC = 0.02
KEEP_AFTER_SEC = 0.06
# How far a guessed part start may move to reach a real pause
PAUSE_SEARCH_SEC = 0.7
MIN_PAUSE_SEC = 0.06


def clip_key(text: str, voice: dict[str, Any]) -> str:
    """Name a clip after everything that changes how it sounds."""
    settings = {k: v for k, v in voice.items() if v is not None}
    if voice.get("provider") == "custom":
        settings["endpoint"] = load_env_key_with_source("SHOTBOOK_TTS_URL")[0]
    raw = json.dumps({"text": text, "voice": settings}, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(raw.encode("utf8")).hexdigest()[:24]


def _run_ffmpeg(args: list[str], problem: str) -> None:
    proc = subprocess.run(["ffmpeg", "-y", "-v", "error", *args], capture_output=True, text=True)
    if proc.returncode != 0:
        raise WorkerError("FFMPEG_STORY_FAILED", problem, proc.stderr.strip())


def _read_wav(path: pathlib.Path) -> array.array:
    with wave.open(str(path), "rb") as wf:
        samples = array.array("h")
        samples.frombytes(wf.readframes(wf.getnframes()))
        return samples


def _write_wav(path: pathlib.Path, samples: array.array) -> None:
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(RATE)
        wf.writeframes(samples.tobytes())


def load_clip(
    text: str, voice: dict[str, Any], cache_dir: pathlib.Path
) -> tuple[array.array, list[dict[str, Any]], bool]:
    """Return `(samples, word timings, was_cached)`, calling the provider only for new clips."""
    key = clip_key(text, voice)
    wav_path = cache_dir / f"{key}.wav"
    words_path = cache_dir / f"{key}.json"
    if wav_path.is_file() and words_path.is_file():
        return _read_wav(wav_path), json.loads(words_path.read_text(encoding="utf8")), True

    cache_dir.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=cache_dir) as tmp:
        raw_path = pathlib.Path(tmp) / "clip.audio"
        clean_path = pathlib.Path(tmp) / "clip.wav"
        boundaries = speak_clip(text, voice, raw_path)
        _run_ffmpeg(
            ["-i", str(raw_path), "-ac", "1", "-ar", str(RATE), "-c:a", "pcm_s16le", str(clean_path)],
            "The voice provider returned audio that FFmpeg can't read.",
        )
        words_path.write_text(json.dumps(boundaries), encoding="utf8")
        clean_path.replace(wav_path)
    return _read_wav(wav_path), boundaries, False


def _frame_levels(samples: array.array) -> list[float]:
    levels = []
    for i in range(0, len(samples), FRAME):
        chunk = samples[i : i + FRAME]
        levels.append(math.sqrt(sum(s * s for s in chunk) / len(chunk)) / 32768)
    return levels


def _quiet_limit(levels: list[float]) -> float:
    loud = sorted(levels)[int(len(levels) * 0.95)]
    return max(0.002, loud * 0.06)


def find_pauses(samples: array.array, min_sec: float = MIN_PAUSE_SEC) -> list[tuple[float, float]]:
    """List quiet stretches as `(start, end)` seconds."""
    levels = _frame_levels(samples)
    limit = _quiet_limit(levels)
    pauses: list[tuple[float, float]] = []
    start: int | None = None
    for i, level in enumerate([*levels, 1.0]):
        if level < limit:
            start = i if start is None else start
        elif start is not None:
            if (i - start) / 100 >= min_sec:
                pauses.append((start / 100, i / 100))
            start = None
    return pauses


def tidy_clip(
    samples: array.array, boundaries: list[dict[str, Any]], max_pause_sec: float
) -> tuple[array.array, list[dict[str, Any]]]:
    """Trim the ends, shorten long pauses, and level the voice, moving word timings along."""
    if not samples or max(abs(s) for s in samples) < 60:
        raise WorkerError(
            "TTS_SILENT", "The voice provider returned silence.", "Try again, or pick another voice."
        )
    total = len(samples) / RATE
    cuts: list[tuple[float, float]] = []
    for start, end in find_pauses(samples):
        if start == 0:
            cuts.append((0.0, max(0.0, end - KEEP_BEFORE_SEC)))
        elif end >= total - 0.011:
            cuts.append((min(total, start + KEEP_AFTER_SEC), total))
        elif end - start > max_pause_sec:
            cuts.append((start + max_pause_sec / 2, end - max_pause_sec / 2))
    cuts = [(s, e) for s, e in cuts if e > s]

    kept = array.array("h")
    for start, end in compute_keep_segments(total, cuts):
        kept.extend(samples[round(start * RATE) : round(end * RATE)])

    levels = _frame_levels(kept)
    limit = _quiet_limit(levels)
    speech = [level * level for level in levels if level >= limit]
    gain = SPEECH_RMS / math.sqrt(sum(speech) / len(speech))
    gain = min(gain, 0.95 * 32767 / max(abs(s) for s in kept))
    levelled = array.array("h", (int(s * gain) for s in kept))

    end_sec = len(levelled) / RATE
    moved = []
    for b in boundaries:
        start = min(end_sec, shift_timestamp(b["startSec"], cuts))
        end = min(end_sec, shift_timestamp(b["endSec"], cuts))
        moved.append({"word": b["word"], "startSec": start, "endSec": max(start, end)})
    return levelled, moved


def _letters(text: str) -> int:
    return max(1, len(normalize_word_token(text)))


def find_part_starts(
    parts: list[dict[str, Any]],
    boundaries: list[dict[str, Any]],
    samples: array.array,
    starts: list[float] | None = None,
) -> list[float]:
    """Find when each part starts, in seconds from the start of the line."""
    duration = len(samples) / RATE
    if starts:
        return [min(float(s), duration) for s in starts]
    if len(parts) == 1:
        return [0.0]
    weights = [_letters(p["say"]) for p in parts]
    before = [sum(weights[:i]) / sum(weights) for i in range(len(parts))]

    if boundaries:
        letters = [_letters(b["word"]) for b in boundaries]
        total = sum(letters)
        found = [0.0]
        for share in before[1:]:
            done = 0
            for b, count in zip(boundaries, letters, strict=True):
                if done >= share * total - 0.5:
                    break
                done += count
            else:
                b = boundaries[-1]
            found.append(max(found[-1], b["startSec"]))
        return found

    # Without word timings, guess from text length and move to the nearest real pause
    ends = [end for start, end in find_pauses(samples) if start > 0 and end < duration]
    found = [0.0]
    for share in before[1:]:
        guess = share * duration
        near = [t for t in ends if abs(t - guess) <= PAUSE_SEARCH_SEC and t > found[-1] + 0.1]
        found.append(min(near, key=lambda t: abs(t - guess)) if near else max(guess, found[-1]))
    return found


def parse_caption(caption: str) -> list[tuple[str, bool]]:
    """Split a caption into `(word, is_highlighted)`, reading `*stars*` as highlights."""
    out: list[tuple[str, bool]] = []
    inside = False
    for token in caption.split():
        word = token.replace("*", "")
        if not word:
            continue
        marked = inside or "*" in token
        inside ^= token.count("*") % 2 == 1
        if out and not normalize_word_token(word):
            out[-1] = (f"{out[-1][0]} {word}", out[-1][1])
        else:
            out.append((word, marked))
    return out


def time_caption(
    caption: str, say: str, start: float, end: float, boundaries: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Give each caption word a time: its own when it was spoken, otherwise a fair share."""
    words = parse_caption(caption)
    if not words:
        return []
    text = " ".join(word for word, _ in words)
    if boundaries and normalize_word_token(text) == normalize_word_token(say):
        doc = build_script_aligned_transcript(text, boundaries)
        timed = [w for seg in doc["segments"] for w in seg["words"]]
        if len(timed) == len(words):
            return [
                {**t, "word": word, **({"accent": True} if marked else {})}
                for t, (word, marked) in zip(timed, words, strict=True)
            ]
    weights = [_letters(word) + 1 for word, _ in words]
    step = (end - start) / sum(weights)
    out = []
    at = start
    for (word, marked), weight in zip(words, weights, strict=True):
        nxt = at + step * weight
        out.append(
            {"word": word, "startSec": at, "endSec": nxt, **({"accent": True} if marked else {})}
        )
        at = nxt
    return out


def _time_line(
    line: dict[str, Any],
    language: str | None,
    samples: array.array,
    boundaries: list[dict[str, Any]],
    offset: float,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Return the line's timings and its caption words, both in seconds of the whole video."""
    parts = line["parts"]
    duration = len(samples) / RATE
    starts = find_part_starts(parts, boundaries, samples, line.get("starts"))
    ends = [*starts[1:], duration]
    timed_parts = []
    words: list[dict[str, Any]] = []
    for part, start, end in zip(parts, starts, ends, strict=True):
        spoken = [b for b in boundaries if start - 0.001 <= b["startSec"] < end - 0.001]
        # Words without a caption stay in the transcript, hidden, so scenes can still use them
        shown = line.get("captions", True) and bool(part["caption"])
        for word in time_caption(part["caption"] or part["say"], part["say"], start, end, spoken):
            words.append(
                {
                    **word,
                    "startSec": round(offset + word["startSec"], 3),
                    "endSec": round(offset + max(word["startSec"] + 0.02, word["endSec"]), 3),
                    "line": line["id"],
                    **({} if shown else {"hidden": True}),
                }
            )
        timed_parts.append(
            {
                "startSec": round(offset + start, 3),
                "endSec": round(offset + end, 3),
                "say": part["say"],
                "caption": part["caption"].replace("*", ""),
            }
        )
    timed_line = {
        "id": line["id"],
        "speaker": line["speaker"],
        **({"language": language} if language else {}),
        "startSec": round(offset, 3),
        "endSec": round(offset + duration, 3),
        "parts": timed_parts,
    }
    return timed_line, words


def build_story_voice(
    story: dict[str, Any],
    out_audio: pathlib.Path,
    out_words: pathlib.Path,
    cache_dir: pathlib.Path,
) -> dict[str, Any]:
    """Speak every line in its own voice, join them, and write audio plus line and word timings."""
    track = array.array("h", bytes(2 * round(story["leadSec"] * RATE)))
    lines: list[dict[str, Any]] = []
    segments: list[dict[str, Any]] = []
    usage: dict[str, dict[str, int]] = {}
    made = 0

    for index, line in enumerate(story["lines"]):
        voice = dict(story["voices"][line["speaker"]])
        language = line.get("language") or voice.get("language") or story.get("language")
        if language:
            voice["language"] = language
        text = " ".join(part["say"] for part in line["parts"])
        try:
            samples, boundaries, cached = load_clip(text, voice, cache_dir)
            samples, boundaries = tidy_clip(samples, boundaries, story["maxPauseSec"])
        except WorkerError as exc:
            raise WorkerError(exc.code, f'Line "{line["id"]}": {exc}', exc.hint) from exc
        except Exception as exc:
            raise WorkerError(
                "TTS_FAILED",
                f'Line "{line["id"]}": {str(exc) or exc.__class__.__name__}',
                "Run the command again. Finished lines are cached and won't be made twice.",
            ) from exc
        spent = usage.setdefault(voice["provider"], {"sent": 0, "reused": 0})
        spent["reused" if cached else "sent"] += len(text)
        made += not cached

        timed_line, words = _time_line(line, language, samples, boundaries, len(track) / RATE)
        lines.append(timed_line)
        if words:
            segments.append(
                {
                    "startSec": words[0]["startSec"],
                    "endSec": words[-1]["endSec"],
                    "text": " ".join(w["word"] for w in words),
                    "words": words,
                }
            )
        track.extend(samples)
        last = index == len(story["lines"]) - 1
        gap = story["outroSec"] if last else line["gapSec"]
        track.extend(array.array("h", bytes(2 * round(gap * RATE))))

    out_audio.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out_audio.parent) as tmp:
        joined = pathlib.Path(tmp) / "joined.wav"
        _write_wav(joined, track)
        _run_ffmpeg(
            [
                *["-i", str(joined), "-af", "aformat=channel_layouts=stereo,loudnorm=I=-14:TP=-1:LRA=11"],
                *["-ar", "48000", "-ac", "2", "-t", str(len(track) / RATE), str(out_audio)],
            ],
            "FFmpeg couldn't join the story's lines.",
        )

    doc = {
        "language": (story.get("language") or "en").split("-")[0],
        "durationSec": round(len(track) / RATE, 3),
        "segments": segments,
        "lines": lines,
    }
    out_words.parent.mkdir(parents=True, exist_ok=True)
    out_words.write_text(json.dumps(doc, indent=2, ensure_ascii=False), encoding="utf8")
    summary = summarize_transcript(doc)
    return {
        "outFile": str(out_audio),
        "wordsFile": str(out_words),
        "durationSec": doc["durationSec"],
        "wordCount": summary["wordCount"],
        "lineCount": len(lines),
        "clips": {"made": made, "reused": len(lines) - made},
        "characters": {
            "sent": sum(u["sent"] for u in usage.values()),
            "reused": sum(u["reused"] for u in usage.values()),
            "byProvider": usage,
        },
        "lines": [
            {k: line[k] for k in ("id", "speaker", "startSec", "endSec")} for line in lines
        ],
        "summary": summary,
    }
