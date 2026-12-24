"""FFmpeg silence tightening, EBU R128 loudness normalization, and timestamp remapping."""

import json
import math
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

# Recordings can start late or skip samples. Fill those gaps, so sound time equals picture time.
_STEADY_AUDIO = "aresample=48000:async=1:first_pts=0,"
_LEVEL_AUDIO = "aformat=channel_layouts=stereo,loudnorm=I=-14:TP=-1:LRA=11"
# Phones record HDR as HLG or PQ. Shown without conversion, it looks grey and washed out.
_HDR_TRANSFERS = {"arib-std-b67", "smpte2084"}
_HDR_TO_SDR = (
    "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,"
    "tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,"
)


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
            keeps.append((round(cursor, 6), round(c_start, 6)))
        cursor = max(cursor, c_end)
    if total_duration > cursor:
        keeps.append((round(cursor, 6), round(total_duration, 6)))
    return [(s, e) for s, e in keeps if e - s > 0.02]


def snap_cuts_to_frames(cuts: list[tuple[float, float]], fps: float) -> list[tuple[float, float]]:
    """Shrink each cut to whole frames, so picture and sound lose exactly the same amount.

    Without this, lips drift further from the voice at every cut.
    """
    snapped = []
    for start, end in cuts:
        first = math.ceil(start * fps - 1e-6)
        last = math.floor(end * fps + 1e-6)
        if last > first:
            snapped.append((first / fps, last / fps))
    return snapped


def shift_timestamp(t: float, cuts: list[tuple[float, float]]) -> float:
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
            ns = shift_timestamp(float(w["startSec"]), cuts)
            ne = max(ns + 0.02, shift_timestamp(float(w["endSec"]), cuts))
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


def _probe(media_path: pathlib.Path, entries: str) -> dict[str, Any]:
    proc = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", entries, "-of", "json", str(media_path)],
        capture_output=True,
        text=True,
        encoding="utf8",
        errors="replace",
        check=False,
    )
    if proc.returncode != 0:
        raise WorkerError(
            "FFPROBE_FAILED",
            f"ffprobe couldn't read {media_path}.",
            proc.stderr.strip() or "Verify FFmpeg/ffprobe are installed with `shotbook doctor`.",
        )
    return json.loads(proc.stdout or "{}")


def _probe_duration(audio_path: pathlib.Path) -> float:
    raw = _probe(audio_path, "format=duration").get("format", {}).get("duration")
    try:
        return float(raw)
    except (TypeError, ValueError) as exc:
        raise WorkerError(
            "FFPROBE_INVALID_DURATION",
            f"ffprobe couldn't determine duration of {audio_path} (got {raw!r}).",
            "Ensure the audio file is a valid non-empty media file.",
        ) from exc


def _probe_take(take_path: pathlib.Path, fps: float) -> tuple[float, bool]:
    """Return how long a take has both picture and sound, in whole frames, and whether it's HDR."""
    streams = _probe(take_path, "stream=codec_type,duration,color_transfer").get("streams", [])
    if not any(st.get("codec_type") == "audio" for st in streams):
        raise WorkerError(
            "TAKE_HAS_NO_SOUND",
            f"{take_path.name} has no sound, so there are no pauses to find.",
            "Use the recording that has the voice in it.",
        )
    lengths = [_probe_duration(take_path)]
    lengths += [float(st["duration"]) for st in streams if _is_number(st.get("duration"))]
    is_hdr = any(st.get("color_transfer") in _HDR_TRANSFERS for st in streams)
    return math.floor(min(lengths) * fps + 1e-6) / fps, is_hdr


def _is_number(value: Any) -> bool:
    try:
        return float(value) > 0
    except (TypeError, ValueError):
        return False


def _run_ffmpeg(args: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["ffmpeg", "-nostats", *args],
        capture_output=True,
        text=True,
        encoding="utf8",
        errors="replace",
        check=False,
    )


def _run_filter_graph(
    inputs: list[pathlib.Path], graph: str, tail_args: list[str]
) -> subprocess.CompletedProcess[str]:
    """Run FFmpeg with a filter graph, moving a long one into a file to fit the command line."""
    base = ["-y", *(arg for path in inputs for arg in ("-i", str(path)))]
    if len(graph) < 16000:
        return _run_ffmpeg([*base, "-filter_complex", graph, *tail_args])
    with tempfile.TemporaryDirectory() as tmp:
        script = pathlib.Path(tmp) / "graph.txt"
        script.write_text(graph, encoding="utf8")
        done = _run_ffmpeg([*base, "-/filter_complex", str(script), *tail_args])
        if done.returncode != 0 and "Unrecognized option '/filter_complex'" in done.stderr:
            done = _run_ffmpeg([*base, "-filter_complex_script", str(script), *tail_args])
        return done


def _any_of(terms: list[str]) -> str:
    """Add up FFmpeg conditions in nested pairs, because it rejects a flat list of about 100."""
    if len(terms) == 1:
        return terms[0]
    half = len(terms) // 2
    return f"({_any_of(terms[:half])}+{_any_of(terms[half:])})"


def _cut_picture(
    take_path: pathlib.Path,
    voice_path: pathlib.Path,
    out_video: pathlib.Path,
    keeps: list[tuple[float, float]],
    fps: float,
    is_hdr: bool,
) -> None:
    """Keep the same stretches of picture as of sound, and pair them with the finished voice."""
    if is_hdr and " zscale " not in _run_ffmpeg(["-hide_banner", "-filters"]).stdout:
        raise WorkerError(
            "HDR_NOT_SUPPORTED",
            f"{take_path.name} is HDR, and this FFmpeg can't convert it to normal colours.",
            "Install a full FFmpeg build (one with zscale), or export the take as SDR.",
        )
    frames = _any_of([f"between(n,{round(s * fps)},{round(e * fps) - 1})" for s, e in keeps])
    graph = (
        # A steady frame rate first, because phones vary theirs and frame numbers must mean time
        f"[0:v:0]fps={fps:g}:start_time=0,select='{frames}',setpts=N/({fps:g}*TB),"
        f"{_HDR_TO_SDR if is_hdr else ''}scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p[v]"
    )
    out_video.parent.mkdir(parents=True, exist_ok=True)
    done = _run_filter_graph(
        [take_path, voice_path],
        graph,
        [
            *("-map", "[v]", "-map", "1:a", "-r", f"{fps:g}"),
            *("-c:v", "libx264", "-preset", "fast", "-crf", "18", "-g", str(round(fps))),
            *("-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(out_video)),
        ],
    )
    if done.returncode != 0:
        raise WorkerError(
            "FFMPEG_TIGHTEN_FAILED",
            f"FFmpeg couldn't cut the picture of {take_path.name}.",
            done.stderr.strip()[-600:],
        )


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
    out_video: pathlib.Path | None = None,
    fps: float = 30.0,
) -> dict[str, Any]:
    """Detect long pauses, cut dead air, normalize loudness to -14 LUFS, and remap timings.

    With `out_video`, `audio_path` is a filmed take, and its picture gets the same cuts.
    """
    if not audio_path.is_file():
        raise WorkerError("NO_AUDIO", f"Audio file not found: {audio_path}", "Provide audio/voice.mp3.")
    if audio_path.resolve() == out_audio.resolve():
        raise WorkerError(
            "SAME_INPUT_OUTPUT",
            "Source audio and output audio cannot be the same file.",
            "Pass a source file like audio/voice.mp3 instead of audio/voice_tight.wav.",
        )
    if out_video and audio_path.resolve() == out_video.resolve():
        raise WorkerError(
            "SAME_INPUT_OUTPUT",
            f"{audio_path.name} is the file this command writes.",
            "Pass the original recording instead.",
        )

    is_hdr = False
    if out_video:
        total_dur, is_hdr = _probe_take(audio_path, fps)
    else:
        total_dur = _probe_duration(audio_path)
    steady = _STEADY_AUDIO if out_video else ""

    detect = _run_ffmpeg(
        [
            *("-i", str(audio_path), "-vn"),
            *("-af", f"{steady}silencedetect=noise={noise_db}dB:d={min_silence_sec}"),
            *("-f", "null", "-"),
        ]
    )
    cuts = [(s, min(e, total_dur)) for s, e in parse_silence_intervals(detect.stderr) if s < total_dur]
    if out_video:
        cuts = snap_cuts_to_frames(cuts, fps)
    keeps = compute_keep_segments(total_dur, cuts) or [(0.0, total_dur)]

    out_audio.parent.mkdir(parents=True, exist_ok=True)
    tail_args = ["-ar", "48000", "-ac", "2", str(out_audio)]
    if cuts or out_video:
        n = len(keeps)
        copies = "".join(f"[in{idx}]" for idx in range(n))
        parts = [
            f"[in{idx}]atrim=start={s}:end={e},asetpts=PTS-STARTPTS[a{idx}]"
            for idx, (s, e) in enumerate(keeps)
        ]
        joined = "".join(f"[a{idx}]" for idx in range(n))
        graph = (
            f"[0:a:0]{steady}asplit={n}{copies};{';'.join(parts)};"
            f"{joined}concat=n={n}:v=0:a=1,{_LEVEL_AUDIO}[out]"
        )
        render = _run_filter_graph([audio_path], graph, ["-map", "[out]", *tail_args])
    else:
        render = _run_ffmpeg(["-y", "-i", str(audio_path), "-af", _LEVEL_AUDIO, *tail_args])
    if render.returncode != 0:
        raise WorkerError("FFMPEG_TIGHTEN_FAILED", "FFmpeg tighten failed.", render.stderr.strip())
    if out_video:
        _cut_picture(audio_path, out_audio, out_video, keeps, fps, is_hdr)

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
        **({"outVideo": str(out_video)} if out_video else {}),
        "outWords": str(out_words) if wrote_words else None,
        "cutCount": len(cuts),
        "trimmedSec": trimmed_sec,
        "finalDurationSec": round(final_dur, 3),
        **(
            {"wordCount": summary["wordCount"], "summary": summary}
            if summary is not None
            else {}
        ),
    }
