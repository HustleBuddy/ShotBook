"""Unit tests for Shotbook Python media worker adapters."""

import array
import base64
import json
import math
import pathlib
import sys
from typing import Any

import pytest

WORKER_DIR = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(WORKER_DIR))

from adapters import story as story_adapter
from adapters import tts as tts_adapter
from adapters.env import load_env_key
from adapters.net import HttpError
from adapters.stock import is_commercial_license_safe, slugify, validate_public_https_url
from adapters.tighten import (
    compute_keep_segments,
    format_srt,
    parse_silence_intervals,
    remap_transcript_for_cuts,
    snap_cuts_to_frames,
    tighten_audio,
)
from adapters.transcript_utils import (
    build_script_aligned_transcript,
    join_split_numbers,
    summarize_transcript,
)
from adapters.tts import WorkerError, run_sarvam_tts, synthesize_tts
from adapters.voice_check import check_voice, compare_line, sound_key


def test_env_key_lookup(tmp_path: pathlib.Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("DEMO_TEST_KEY", raising=False)
    (tmp_path / ".env").write_text(
        '# comment\nDEMO_TEST_KEY="secret-123"\nINLINE_KEY=abc # trailing comment\n',
        encoding="utf8",
    )
    assert load_env_key("DEMO_TEST_KEY", [tmp_path]) == "secret-123"
    assert load_env_key("INLINE_KEY", [tmp_path]) == "abc"


def test_custom_tts_blocks_shell_key_exfiltration_to_dotenv_url(
    tmp_path: pathlib.Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("TTS_API_KEY", "shell-secret")
    monkeypatch.delenv("SHOTBOOK_TTS_URL", raising=False)
    monkeypatch.chdir(tmp_path)
    (tmp_path / ".env").write_text("SHOTBOOK_TTS_URL=https://example.com/tts\n", encoding="utf8")
    script = tmp_path / "script.txt"
    script.write_text("Hello world", encoding="utf8")
    with pytest.raises(WorkerError) as exc:
        synthesize_tts(script, tmp_path / "voice.mp3", provider="custom")
    assert exc.value.code == "UNTRUSTED_TTS_ENDPOINT"


def test_silence_parsing_and_timestamp_remap() -> None:
    stderr = "\n".join(
        [
            "[silencedetect @ 0x1] silence_start: 1.00",
            "[silencedetect @ 0x1] silence_end: 2.16 | silence_duration: 1.16",
        ]
    )
    cuts = parse_silence_intervals(stderr, keep_pad_sec=0.08, min_cut_sec=0.25)
    assert cuts == [(1.08, 2.08)]
    assert compute_keep_segments(4.0, cuts) == [(0.0, 1.08), (2.08, 4.0)]

    transcript = {
        "language": "en",
        "durationSec": 4.0,
        "segments": [
            {
                "startSec": 0.2,
                "endSec": 3.0,
                "text": "Hello world",
                "words": [
                    {"word": "Hello", "startSec": 0.2, "endSec": 0.6},
                    {"word": "world", "startSec": 2.4, "endSec": 2.9},
                ],
            }
        ],
    }
    remapped = remap_transcript_for_cuts(transcript, cuts)
    assert remapped["durationSec"] == 3.0
    assert remapped["segments"][0]["words"][0]["startSec"] == 0.2
    assert remapped["segments"][0]["words"][1]["startSec"] == 1.4


def test_join_split_numbers_keeps_timing_and_leaves_other_words_alone() -> None:
    words = [
        {"word": "got", "startSec": 0.0, "endSec": 0.2},
        {"word": "72", "startSec": 0.3, "endSec": 0.7},
        {"word": ",000,", "startSec": 0.7, "endSec": 1.1},
        {"word": "at", "startSec": 1.2, "endSec": 1.3},
        {"word": "3", "startSec": 1.4, "endSec": 1.5},
        {"word": ".5", "startSec": 1.5, "endSec": 1.7},
        {"word": "%", "startSec": 1.7, "endSec": 1.8},
        {"word": "10", "startSec": 1.9, "endSec": 2.0},
        {"word": "20", "startSec": 2.1, "endSec": 2.2},
    ]
    joined = join_split_numbers(words)
    assert [w["word"] for w in joined] == ["got", "72,000,", "at", "3.5%", "10", "20"]
    assert joined[1]["startSec"] == 0.3
    assert joined[1]["endSec"] == 1.1


def test_srt_formatting() -> None:
    transcript = {
        "segments": [
            {
                "words": [
                    {"word": "Ship", "startSec": 0.5, "endSec": 0.9},
                    {"word": "faster", "startSec": 0.95, "endSec": 1.4},
                ]
            }
        ]
    }
    srt = format_srt(transcript)
    assert "00:00:00,500 --> 00:00:01,400" in srt
    assert "Ship faster" in srt


def test_stock_license_filter_and_slug() -> None:
    assert is_commercial_license_safe("CC0 1.0")
    assert is_commercial_license_safe("CC BY-SA 4.0")
    assert is_commercial_license_safe("CC BY 4.0 (Finland)")
    assert not is_commercial_license_safe("Not Public Domain")
    assert not is_commercial_license_safe("Not CC0")
    assert not is_commercial_license_safe("CC BY-NC 4.0")
    assert not is_commercial_license_safe("CC BY-ND 3.0")
    assert slugify("Dark Developer Desk!") == "dark_developer_desk"


def test_ssrf_url_validation() -> None:
    validate_public_https_url("https://images.pexels.com/photos/1/test.jpg")
    for bad in [
        "file:///etc/passwd",
        "http://images.pexels.com/test.jpg",
        "https://127.0.0.1/secret",
        "https://169.254.169.254/latest/meta-data",
    ]:
        with pytest.raises(WorkerError) as exc:
            validate_public_https_url(bad)
        assert exc.value.code == "UNSAFE_URL"


def test_tts_rejects_unknown_provider(tmp_path: pathlib.Path) -> None:
    script = tmp_path / "script.txt"
    script.write_text("Hello world", encoding="utf8")
    with pytest.raises(WorkerError) as exc:
        synthesize_tts(script, tmp_path / "voice.mp3", provider="invalid")
    assert exc.value.code == "UNKNOWN_TTS_PROVIDER"


def test_tighten_rejects_same_input_and_output(tmp_path: pathlib.Path) -> None:
    wav = tmp_path / "voice_tight.wav"
    wav.write_bytes(b"RIFF")
    with pytest.raises(WorkerError) as exc:
        tighten_audio(wav, wav, tmp_path / "words_tight.json")
    assert exc.value.code == "SAME_INPUT_OUTPUT"


def test_parse_negative_and_scientific_silence_timestamps() -> None:
    stderr = "[silencedetect @ 0x1] silence_start: -1.5e-05\n[silencedetect @ 0x1] silence_end: 0.65"
    cuts = parse_silence_intervals(stderr, keep_pad_sec=0.05, min_cut_sec=0.25)
    assert cuts == [(0.05, 0.6)]


def test_cuts_snap_inward_to_whole_frames() -> None:
    cuts = snap_cuts_to_frames([(1.01, 2.02), (3.0, 4.0), (5.001, 5.02)], fps=30)
    # Never wider than the pause, exact on the grid, and dropped when no whole frame fits
    assert cuts == [(31 / 30, 60 / 30), (3.0, 4.0)]
    kept = compute_keep_segments(6.0, cuts)
    assert all(abs(sec * 30 - round(sec * 30)) < 1e-4 for span in kept for sec in span)


def test_script_aligned_transcript_preserves_punctuation_and_hyphens() -> None:
    script = "Meet CrackWithBuddy, a real-time AI copilot. Start free today!"
    boundaries = [
        {"word": "Meet", "startSec": 0.1, "endSec": 0.35},
        {"word": "CrackWithBuddy", "startSec": 0.36, "endSec": 1.05},
        {"word": "a", "startSec": 1.36, "endSec": 1.39},
        {"word": "real-time", "startSec": 1.4, "endSec": 1.98},
        {"word": "AI", "startSec": 1.99, "endSec": 2.3},
        {"word": "copilot", "startSec": 2.31, "endSec": 2.9},
        {"word": "Start", "startSec": 3.5, "endSec": 3.85},
        {"word": "free", "startSec": 3.86, "endSec": 4.05},
        {"word": "today", "startSec": 4.06, "endSec": 4.4},
    ]
    doc = build_script_aligned_transcript(script, boundaries, duration_sec=4.6, language="en")
    assert len(doc["segments"]) == 2
    assert doc["segments"][0]["text"] == "Meet CrackWithBuddy, a real-time AI copilot."
    assert doc["segments"][1]["text"] == "Start free today!"
    words = [w["word"] for s in doc["segments"] for w in s["words"]]
    assert words == [
        "Meet",
        "CrackWithBuddy,",
        "a",
        "real-time",
        "AI",
        "copilot.",
        "Start",
        "free",
        "today!",
    ]
    summary = summarize_transcript(doc)
    assert summary["wordCount"] == 9
    assert summary["tailGapSec"] == 0.2
    assert summary["largeGaps"] == []


def test_script_aligned_transcript_handles_expanded_tokens_and_large_gaps() -> None:
    script = "Check CrackWithBuddy.ai — ready now."
    boundaries = [
        {"word": "Check", "startSec": 0.1, "endSec": 0.4},
        {"word": "CrackWithBuddy", "startSec": 0.45, "endSec": 1.2},
        {"word": "dot", "startSec": 1.21, "endSec": 1.4},
        {"word": "ai", "startSec": 1.41, "endSec": 1.7},
        {"word": "ready", "startSec": 6.2, "endSec": 6.5},
        {"word": "now", "startSec": 6.55, "endSec": 6.9},
    ]
    doc = build_script_aligned_transcript(script, boundaries, duration_sec=7.0)
    words = [w for s in doc["segments"] for w in s["words"]]
    assert [w["word"] for w in words] == ["Check", "CrackWithBuddy.ai", "ready", "now."]
    assert words[1]["startSec"] == 0.45
    assert words[1]["endSec"] == 1.7
    summary = summarize_transcript(doc)
    assert len(summary["largeGaps"]) == 1
    assert summary["largeGaps"][0]["beforeWord"] == "ready"
    assert summary["largeGaps"][0]["gapSec"] == 4.5


def test_synthesize_tts_writes_words_json_from_edge_boundaries(
    tmp_path: pathlib.Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import adapters.tts as tts_mod

    async def fake_edge_tts(
        text: str,
        out_path: pathlib.Path,
        voice: str,
        rate: str,
    ) -> list[dict[str, object]]:
        out_path.write_bytes(b"ID3fake")
        return [
            {"word": "Hello", "startSec": 0.05, "endSec": 0.4},
            {"word": "world", "startSec": 0.42, "endSec": 0.85},
        ]

    monkeypatch.setattr(tts_mod, "_run_edge_tts", fake_edge_tts)
    monkeypatch.setattr(tts_mod, "_probe_audio_duration_optional", lambda _p: 1.0)
    script = tmp_path / "script.txt"
    script.write_text("Hello world!", encoding="utf8")
    out_mp3 = tmp_path / "audio" / "voice.mp3"
    out_words = tmp_path / "audio" / "words.json"

    res = synthesize_tts(script, out_mp3, provider="edge", words_out_path=out_words)
    assert out_mp3.is_file()
    assert out_words.is_file()
    assert res["wordsFile"] == str(out_words)
    assert res["wordCount"] == 2
    assert res["summary"]["tailGapSec"] == 0.15


def _tone(*parts: tuple[float, float]) -> array.array:
    """Build a clip from `(seconds, loudness)` stretches."""
    out = array.array("h")
    for seconds, level in parts:
        for i in range(round(seconds * story_adapter.RATE)):
            out.append(int(level * 32767 * math.sin(i * 0.05)))
    return out


def test_sarvam_request_and_key_stay_private(
    tmp_path: pathlib.Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    sent: dict = {}

    def fake_post(url, headers, data, **_kwargs):
        sent.update(url=url, headers=headers, body=json.loads(data))
        return json.dumps({"audios": [base64.b64encode(b"RIFF").decode()]}).encode(), "json"

    monkeypatch.setenv("SARVAM_API_KEY", "sk-test-only")
    monkeypatch.setattr(tts_adapter, "open_safe_https", fake_post)
    out = tmp_path / "clip.wav"
    run_sarvam_tts("नमस्ते", out, voice="shubh", pace=1.1, model="bulbul:v3", language="hi-IN")
    assert out.read_bytes() == b"RIFF"
    assert sent["headers"]["api-subscription-key"] == "sk-test-only"
    assert sent["body"] == {
        "text": "नमस्ते",
        "language_code": "hi-IN",
        "pace": 1.1,
        "speech_sample_rate": 24000,
        "output_audio_codec": "wav",
        "speaker": "shubh",
        "model": "bulbul:v3",
    }

    def refuse(*_args, **_kwargs):
        err = HttpError("HTTP_ERROR", "HTTP 400", "")
        err.status, err.body = 400, b'{"error": {"message": "Unknown speaker"}}'
        raise err

    monkeypatch.setattr(tts_adapter, "open_safe_https", refuse)
    with pytest.raises(WorkerError, match="Unknown speaker") as exc:
        run_sarvam_tts("hi", out)
    assert "sk-test-only" not in f"{exc.value}{exc.value.hint}"


def test_sarvam_needs_a_key(tmp_path: pathlib.Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(tts_adapter, "load_env_key_with_source", lambda _key: (None, None))
    with pytest.raises(WorkerError) as exc:
        run_sarvam_tts("hi", tmp_path / "clip.wav")
    assert exc.value.code == "MISSING_SARVAM_KEY"


def test_clip_cache_reuses_only_identical_clips(
    tmp_path: pathlib.Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    spoken: list[str] = []

    def fake_speak(text, _voice, out_path):
        spoken.append(text)
        out_path.write_bytes(b"audio")
        return [{"word": text, "startSec": 0.1, "endSec": 0.4}]

    def fake_ffmpeg(args, _problem):
        story_adapter._write_wav(pathlib.Path(args[-1]), _tone((0.5, 0.4)))

    monkeypatch.setattr(story_adapter, "speak_clip", fake_speak)
    monkeypatch.setattr(story_adapter, "_run_ffmpeg", fake_ffmpeg)
    voice = {"provider": "edge", "voice": "a", "pace": 1}
    first = story_adapter.load_clip("Hi", voice, tmp_path)
    again = story_adapter.load_clip("Hi", voice, tmp_path)
    assert (first[2], again[2]) == (False, True)
    assert again[:2] == first[:2]
    for text, settings in [
        ("Hi!", voice),
        ("Hi", {**voice, "pace": 1.1}),
        ("Hi", {**voice, "voice": "b"}),
        ("Hi", {**voice, "model": "m"}),
    ]:
        assert story_adapter.load_clip(text, settings, tmp_path)[2] is False
    assert len(spoken) == 5


def test_tidy_clip_trims_shortens_and_levels() -> None:
    clip = _tone((0.5, 0), (1.0, 0.1), (1.0, 0), (1.0, 0.1), (0.5, 0))
    words = [
        {"word": "one", "startSec": 0.5, "endSec": 1.5},
        {"word": "two", "startSec": 2.5, "endSec": 3.5},
    ]
    tidy, moved = story_adapter.tidy_clip(clip, words, max_pause_sec=0.2)
    assert len(tidy) / story_adapter.RATE == pytest.approx(2.28, abs=0.05)
    assert moved[0]["startSec"] == pytest.approx(0.02, abs=0.02)
    assert moved[1]["startSec"] == pytest.approx(1.22, abs=0.03)
    quiet, _ = story_adapter.tidy_clip(_tone((1.0, 0.02)), [], 0.2)
    loud, _ = story_adapter.tidy_clip(_tone((1.0, 0.8)), [], 0.2)
    assert max(quiet) == pytest.approx(max(loud), rel=0.05)
    with pytest.raises(WorkerError, match="silence"):
        story_adapter.tidy_clip(_tone((1.0, 0)), [], 0.2)


def test_part_starts_use_word_timings_then_pauses_then_manual() -> None:
    parts = [{"say": "one two"}, {"say": "three four"}]
    clip = _tone((0.9, 0.3), (0.2, 0), (1.0, 0.3))
    words = [
        {"word": w, "startSec": s, "endSec": s + 0.2}
        for w, s in [("one", 0.0), ("two", 0.3), ("three", 1.13), ("four", 1.5)]
    ]
    assert story_adapter.find_part_starts(parts, words, clip) == [0.0, 1.13]
    assert story_adapter.find_part_starts(parts, [], clip)[1] == pytest.approx(1.1, abs=0.02)
    assert story_adapter.find_part_starts(parts, words, clip, [0, 0.7]) == [0.0, 0.7]


def test_caption_words_keep_their_own_time_or_share_the_part() -> None:
    assert story_adapter.parse_caption("The *extra data* , here!") == [
        ("The", False),
        ("extra", True),
        ("data ,", True),
        ("here!", False),
    ]
    spoken = [
        {"word": "Spare", "startSec": 1.0, "endSec": 1.2},
        {"word": "data", "startSec": 1.8, "endSec": 2.0},
    ]
    same = story_adapter.time_caption("*Spare* data", "Spare data", 1.0, 2.0, spoken)
    assert [(w["startSec"], w.get("accent")) for w in same] == [(1.0, True), (1.8, None)]
    other = story_adapter.time_caption("Hidden copies", "chhupi hui copy", 1.0, 2.0, spoken)
    assert other[0]["startSec"] == 1.0
    assert other[-1]["endSec"] == pytest.approx(2.0)


def test_story_voice_writes_lines_words_and_usage(
    tmp_path: pathlib.Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        story_adapter, "load_clip", lambda text, voice, _dir: (_tone((1.0, 0.3)), [], text == "two")
    )
    monkeypatch.setattr(story_adapter, "_run_ffmpeg", lambda _args, _problem: None)
    line = {"speaker": "host", "gapSec": 0.5, "captions": True}
    story = {
        "leadSec": 0.2,
        "outroSec": 1,
        "maxPauseSec": 0.3,
        "voices": {"host": {"provider": "sarvam", "pace": 1}},
        "lines": [
            {**line, "id": "a", "parts": [{"say": "one!", "caption": "ek"}]},
            {**line, "id": "b", "parts": [{"say": "two", "caption": ""}]},
        ],
    }
    words_path = tmp_path / "words.json"
    data = story_adapter.build_story_voice(story, tmp_path / "v.wav", words_path, tmp_path)
    doc = json.loads(words_path.read_text(encoding="utf8"))
    assert [(x["id"], x["startSec"], x["endSec"]) for x in doc["lines"]] == [
        ("a", 0.2, 1.2),
        ("b", 1.7, 2.7),
    ]
    assert doc["durationSec"] == 3.7
    assert [w.get("hidden") for s in doc["segments"] for w in s["words"]] == [None, True]
    assert data["characters"]["byProvider"] == {"sarvam": {"sent": 4, "reused": 3}}


def test_sound_key_matches_across_scripts() -> None:
    for latin, hindi in [("data", "डेटा"), ("scan", "स्कैन"), ("code", "कोड"), ("percent", "परसेंट")]:
        assert sound_key(latin) == sound_key(hindi)
    assert sound_key("Phone!") == sound_key("fone")
    assert sound_key("404") == "404"
    assert sound_key("தரவு") == sound_key("தரவு,") != ""


def test_compare_line_lists_only_wrong_words() -> None:
    said = "उसमें extra data होता है।"
    assert compare_line(said, "उसमें एक्स्ट्रा डेटा होता है")[0] == []
    assert compare_line(said, "उसमें एक्स्ट्रा पैसा होता है")[0] == ["data"]
    # "It" has one consonant, which is too little to judge
    assert compare_line("It still scans!", "")[0] == ["still", "scans"]


def test_voice_check_listens_again_to_skipped_lines(
    tmp_path: pathlib.Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from types import SimpleNamespace

    import adapters.voice_check as voice_adapter

    calls: list[dict[str, Any]] = []

    def spoken(text: str, start: float) -> list[SimpleNamespace]:
        return [
            SimpleNamespace(word=f" {word}", start=start + i * 0.3, end=start + i * 0.3 + 0.2)
            for i, word in enumerate(text.split())
        ]

    class FakeModel:
        hf_tokenizer = SimpleNamespace(
            token_to_id=lambda _token: 3, decode=lambda ids: ["thirty", "30", "%"][ids[0]]
        )

        def transcribe(self, _path: str, **options: Any) -> tuple[list[Any], Any]:
            calls.append(options)
            words = spoken("up to thirty percent comes back", 2.0)
            if "clip_timestamps" in options:
                words = spoken("the code is torn", 0.0)
            return [SimpleNamespace(words=words)], SimpleNamespace(language="en")

    monkeypatch.setattr(voice_adapter, "load_whisper", lambda _model: FakeModel())
    video = tmp_path / "video.mp4"
    video.write_bytes(b"x")
    lines = [
        {"said": "The code is torn", "startSec": 0, "endSec": 1.8, "language": "en-US"},
        {"said": "Up to ninety percent comes back", "startSec": 2, "endSec": 3.5},
    ]
    result = check_voice(lines, video, "tiny")
    assert [line["doubtfulWords"] for line in result["lines"]] == [[], ["ninety"]]
    assert calls[0]["language"] == "en"
    # Digits are off, because the script spells its numbers out
    assert calls[0]["suppress_tokens"] == [-1, 1, 2]
    assert calls[1]["clip_timestamps"] == [0, 1.8]

    check_voice([{**lines[1], "said": "Up to 30%"}], video, "tiny")
    assert "suppress_tokens" not in calls[2]
