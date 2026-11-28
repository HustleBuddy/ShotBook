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
