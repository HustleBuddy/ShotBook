"""FFmpeg silence tightening, EBU R128 loudness normalization, and timestamp remapping."""

import json
import pathlib
import re
import subprocess
import tempfile
import wave
from typing import Any

from adapters.env import WorkerError
from adapters.transcript_utils import summarize_transcript

_NUM_RE = r"(-?[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)"
SILENCE_START_RE = re.compile(rf"silence_start:\s*{_NUM_RE}")
SILENCE_END_RE = re.compile(rf"silence_end:\s*{_NUM_RE}")


def parse_silence_intervals(
    ffmpeg_stderr: str,
    keep_pad_sec: float = 0.08,
    min_cut_sec: float = 0.25,
) -> list[tuple[float, float]]:
    """Parse FFmpeg silencedetect log into removable silent (cut_start, cut_end) ranges."""
    cuts: list[tuple[float, float]] = []
    pending_start: float | None = None

    for line in ffmpeg_stderr.splitlines():
        m_start = SILENCE_START_RE.search(line)
        if m_start:
            pending_start = float(m_start.group(1))
            continue
        m_end = SILENCE_END_RE.search(line)
        if m_end and pending_start is not None:
            end_val = float(m_end.group(1))
            cut_start = round(pending_start + keep_pad_sec, 3)
            cut_end = round(end_val - keep_pad_sec, 3)
            if cut_end - cut_start >= min_cut_sec:
                cuts.append((cut_start, cut_end))
            pending_start = None
    return cuts


def compute_keep_segments(total_duration: float, cuts: list[tuple[float, float]]) -> list[tuple[float, float]]:
    """Invert removable silence cuts into kept audio (start, end) segments."""
    keeps: list[tuple[float, float]] = []
    cursor = 0.0
    for c_start, c_end in sorted(cuts):
        if c_start > cursor:
            keeps.append((round(cursor, 3), round(c_start, 3)))
        cursor = max(cursor, c_end)
    if total_duration > cursor:
        keeps.append((round(cursor, 3), round(total_duration, 3)))
    return [(s, e) for s, e in keeps if e - s > 0.02]


def _shift_timestamp(t: float, cuts: list[tuple[float, float]]) -> float:
    removed = 0.0
    for c_start, c_end in sorted(cuts):
        if t <= c_start:
            break
        if t >= c_end:
            removed += c_end - c_start
        else:
            removed += t - c_start
            break
    return round(max(0.0, t - removed), 3)


def remap_transcript_for_cuts(
    transcript: dict[str, Any],
    cuts: list[tuple[float, float]],
) -> dict[str, Any]:
    """Remap TranscriptDocument timestamps after silent segments are removed."""
    trimmed_total = sum(e - s for s, e in cuts)
    new_segments = []
    for seg in transcript.get("segments", []):
        new_words = []
        for w in seg.get("words", []):
            ns = _shift_timestamp(float(w["startSec"]), cuts)
            ne = max(ns + 0.02, _shift_timestamp(float(w["endSec"]), cuts))
            new_words.append({"word": w["word"], "startSec": ns, "endSec": round(ne, 3)})
        if new_words:
            new_segments.append(
                {
                    "startSec": new_words[0]["startSec"],
                    "endSec": new_words[-1]["endSec"],
                    "text": seg.get("text", ""),
                    "words": new_words,
                }
            )
    orig_dur = float(transcript.get("durationSec", 0.0))
    return {
        "language": transcript.get("language", "en"),
        "durationSec": round(max(0.0, orig_dur - trimmed_total), 3),
        "segments": new_segments,
    }


def format_srt(transcript: dict[str, Any], max_words_per_cue: int = 7) -> str:
    """Format a TranscriptDocument as standard SRT captions."""
    words = [w for seg in transcript.get("segments", []) for w in seg.get("words", [])]
    lines: list[str] = []
    cue_num = 1
    for i in range(0, len(words), max_words_per_cue):
        chunk = words[i : i + max_words_per_cue]
        start = _srt_time(float(chunk[0]["startSec"]))
        end = _srt_time(float(chunk[-1]["endSec"]))
        text = " ".join(w["word"].strip() for w in chunk)
        lines.append(f"{cue_num}\n{start} --> {end}\n{text}\n")
        cue_num += 1
    return "\n".join(lines)


def _srt_time(sec: float) -> str:
    ms_total = max(0, int(round(sec * 1000)))
    h = ms_total // 3_600_000
    m = (ms_total % 3_600_000) // 60_000
    s = (ms_total % 60_000) // 1000
    ms = ms_total % 1000
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def _probe_duration(audio_path: pathlib.Path) -> float:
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
    if proc.returncode != 0:
        raise WorkerError(
            "FFPROBE_FAILED",
            f"ffprobe couldn't read {audio_path}.",
            proc.stderr.strip() or "Verify FFmpeg/ffprobe are installed with `shotbook doctor`.",
        )
    raw = proc.stdout.strip()
    try:
        return float(raw)
    except ValueError as exc:
        raise WorkerError(
            "FFPROBE_INVALID_DURATION",
            f"ffprobe couldn't determine duration of {audio_path} (got {raw!r}).",
            "Ensure the audio file is a valid non-empty media file.",
        ) from exc


def _wav_duration(wav_path: pathlib.Path) -> float | None:
    try:
        with wave.open(str(wav_path), "rb") as wf:
            rate = wf.getframerate()
            if rate > 0:
                return wf.getnframes() / float(rate)
    except (OSError, wave.Error):
        return None
    return None


def tighten_audio(
    audio_path: pathlib.Path,
    out_audio: pathlib.Path,
    out_words: pathlib.Path,
    transcript_path: pathlib.Path | None = None,
    noise_db: float = -35.0,
    min_silence_sec: float = 0.42,
) -> dict[str, Any]:
    """Detect long pauses, cut dead air, normalize loudness to -14 LUFS, and remap timings."""
    if not audio_path.is_file():
        raise WorkerError("NO_AUDIO", f"Audio file not found: {audio_path}", "Provide audio/voice.mp3.")
    if audio_path.resolve() == out_audio.resolve():
        raise WorkerError(
            "SAME_INPUT_OUTPUT",
            "Source audio and output audio cannot be the same file.",
            "Pass a source file like audio/voice.mp3 instead of audio/voice_tight.wav.",
        )

    total_dur = _probe_duration(audio_path)
    detect = subprocess.run(
        [
            "ffmpeg",
            "-nostats",
            "-i",
            str(audio_path),
            "-af",
            f"silencedetect=noise={noise_db}dB:d={min_silence_sec}",
            "-f",
            "null",
            "-",
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    cuts = [(s, min(e, total_dur)) for s, e in parse_silence_intervals(detect.stderr) if s < total_dur]
    keeps = compute_keep_segments(total_dur, cuts) or [(0.0, total_dur)]

    out_audio.parent.mkdir(parents=True, exist_ok=True)
    base_cmd = ["ffmpeg", "-y", "-i", str(audio_path)]

    if not cuts:
        render = subprocess.run(
            [
                *base_cmd,
                "-af",
                "aformat=channel_layouts=stereo,loudnorm=I=-14:TP=-1:LRA=11",
                "-ar",
                "48000",
                "-ac",
                "2",
                str(out_audio),
            ],
            capture_output=True,
            text=True,
            check=False,
        )
    else:
        filter_parts = [
            f"[0:a]atrim=start={s}:end={e},asetpts=PTS-STARTPTS[a{idx}]"
            for idx, (s, e) in enumerate(keeps)
        ]
        concat_inputs = "".join(f"[a{idx}]" for idx in range(len(keeps)))
        filter_complex = (
            ";".join(filter_parts)
            + f";{concat_inputs}concat=n={len(keeps)}:v=0:a=1,aformat=channel_layouts=stereo,loudnorm=I=-14:TP=-1:LRA=11[out]"
        )
        tail_args = ["-map", "[out]", "-ar", "48000", "-ac", "2", str(out_audio)]

        if len(filter_complex) < 16000:
            render = subprocess.run(
                [*base_cmd, "-filter_complex", filter_complex, *tail_args],
                capture_output=True,
                text=True,
                check=False,
            )
        else:
            script_file = tempfile.NamedTemporaryFile(
                mode="w", suffix=".txt", encoding="utf8", delete=False
            )
            script_path = pathlib.Path(script_file.name)
            try:
                script_file.write(filter_complex)
                script_file.close()
                render = subprocess.run(
                    [*base_cmd, "-/filter_complex", str(script_path), *tail_args],
                    capture_output=True,
                    text=True,
                    check=False,
                )
                if render.returncode != 0 and "Unrecognized option '/filter_complex'" in render.stderr:
                    render = subprocess.run(
                        [*base_cmd, "-filter_complex_script", str(script_path), *tail_args],
                        capture_output=True,
                        text=True,
                        check=False,
                    )
            finally:
                script_path.unlink(missing_ok=True)
    if render.returncode != 0:
        raise WorkerError("FFMPEG_TIGHTEN_FAILED", "FFmpeg tighten failed.", render.stderr.strip())

    trimmed_sec = round(sum(e - s for s, e in cuts), 3)
    final_dur = _wav_duration(out_audio)
    if final_dur is None:
        final_dur = _probe_duration(out_audio)

    wrote_words = False
    summary: dict[str, Any] | None = None
    if transcript_path and transcript_path.is_file():
        orig = json.loads(transcript_path.read_text(encoding="utf8"))
        remapped = remap_transcript_for_cuts(orig, cuts) if cuts else dict(orig)
        remapped["durationSec"] = round(final_dur, 3)
        out_words.parent.mkdir(parents=True, exist_ok=True)
        out_words.write_text(json.dumps(remapped, indent=2), encoding="utf8")
        wrote_words = True
        summary = summarize_transcript(remapped)

    return {
        "outAudio": str(out_audio),
        "outWords": str(out_words) if wrote_words else None,
        "trimmedSec": trimmed_sec,
        "finalDurationSec": round(final_dur, 3),
        **(
            {"wordCount": summary["wordCount"], "summary": summary}
            if summary is not None
            else {}
        ),
    }
