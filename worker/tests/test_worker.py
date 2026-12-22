"""Unit tests for Shotbook Python media worker adapters."""

import pathlib
import sys

import pytest

WORKER_DIR = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(WORKER_DIR))

from adapters.env import load_env_key
from adapters.stock import is_commercial_license_safe, slugify, validate_public_https_url
from adapters.tighten import (
    compute_keep_segments,
    format_srt,
    parse_silence_intervals,
    remap_transcript_for_cuts,
    tighten_audio,
)
from adapters.transcript_utils import (
    build_script_aligned_transcript,
    join_split_numbers,
    summarize_transcript,
)
from adapters.tts import WorkerError, synthesize_tts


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
