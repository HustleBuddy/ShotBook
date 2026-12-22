"""Transcript alignment, sentence grouping, and pacing summary helpers."""

import difflib
import re
from typing import Any

_NON_WORD_RE = re.compile(r"[^\w]+", re.UNICODE)
_SENTENCE_END_RE = re.compile(r'[.!?]["\')\]]*$')


def normalize_word_token(raw: str) -> str:
    """Normalize a token to lowercase letters/digits for sequence alignment."""
    return _NON_WORD_RE.sub("", raw).lower()


_NUMBER_HEAD_RE = re.compile(r"\d$")
_NUMBER_TAIL_RE = re.compile(r"^(?:[.,:]\d|%)")


def join_split_numbers(words: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Join numbers Whisper split in two, such as `72` + `,000,` or `3` + `.5`."""
    out: list[dict[str, Any]] = []
    for word in words:
        if (
            out
            and _NUMBER_HEAD_RE.search(out[-1]["word"])
            and _NUMBER_TAIL_RE.match(word["word"])
        ):
            out[-1] = {
                **out[-1],
                "word": out[-1]["word"] + word["word"],
                "endSec": max(out[-1]["endSec"], word["endSec"]),
            }
        else:
            out.append(word)
    return out


def _split_script_tokens(script_text: str) -> list[str]:
    tokens: list[str] = []
    for raw in script_text.split():
        if normalize_word_token(raw):
            tokens.append(raw)
        elif tokens and raw not in {"—", "–", "-", "--"}:
            tokens[-1] = f"{tokens[-1]} {raw}"
    return tokens


def build_script_aligned_transcript(
    script_text: str,
    boundaries: list[dict[str, Any]],
    duration_sec: float | None = None,
    language: str = "en",
) -> dict[str, Any]:
    """Align original script tokens to Edge TTS WordBoundary timings verbatim."""
    script_tokens = _split_script_tokens(script_text)
    valid_bounds = [
        {
            "word": str(b.get("word", "")).strip(),
            "startSec": max(0.0, float(b.get("startSec", 0.0))),
            "endSec": max(0.0, float(b.get("endSec", 0.0))),
        }
        for b in boundaries
        if str(b.get("word", "")).strip()
    ]

    if not script_tokens:
        aligned = [
            {
                "word": b["word"],
                "startSec": round(b["startSec"], 3),
                "endSec": round(max(b["startSec"] + 0.02, b["endSec"]), 3),
            }
            for b in valid_bounds
        ]
    elif not valid_bounds:
        aligned = []
    else:
        s_norms = [normalize_word_token(t) for t in script_tokens]
        b_norms = [normalize_word_token(b["word"]) for b in valid_bounds]
        matcher = difflib.SequenceMatcher(None, s_norms, b_norms, autojunk=False)

        timed: list[tuple[str, float, float] | None] = [None] * len(script_tokens)
        for tag, i1, i2, j1, j2 in matcher.get_opcodes():
            if tag == "equal":
                for offset in range(i2 - i1):
                    b = valid_bounds[j1 + offset]
                    timed[i1 + offset] = (script_tokens[i1 + offset], b["startSec"], b["endSec"])
            elif tag == "replace" and i2 > i1 and j2 > j1:
                span_start = valid_bounds[j1]["startSec"]
                span_end = max(span_start + 0.04 * (i2 - i1), valid_bounds[j2 - 1]["endSec"])
                weights = [max(1, len(s_norms[idx])) for idx in range(i1, i2)]
                total_w = float(sum(weights))
                cursor = span_start
                for k, idx in enumerate(range(i1, i2)):
                    frac = weights[k] / total_w
                    nxt = span_end if k == (i2 - i1 - 1) else cursor + (span_end - span_start) * frac
                    timed[idx] = (script_tokens[idx], cursor, max(cursor + 0.02, nxt))
                    cursor = nxt

        for idx, item in enumerate(timed):
            if item is not None:
                continue
            prev_end = 0.0
            for back in range(idx - 1, -1, -1):
                prev_item = timed[back]
                if prev_item is not None:
                    prev_end = prev_item[2]
                    break
            next_start = prev_end + 0.12
            for fwd in range(idx + 1, len(timed)):
                fwd_item = timed[fwd]
                if fwd_item is not None:
                    next_start = max(prev_end + 0.04, fwd_item[1])
                    break
            timed[idx] = (script_tokens[idx], prev_end, max(prev_end + 0.02, next_start))

        aligned = [
            {
                "word": tok,
                "startSec": round(start, 3),
                "endSec": round(max(start + 0.02, end), 3),
            }
            for tok, start, end in timed  # type: ignore[misc]
        ]

    segments: list[dict[str, Any]] = []
    cur_words: list[dict[str, Any]] = []
    for idx, word in enumerate(aligned):
        if cur_words:
            prev = cur_words[-1]
            gap = word["startSec"] - prev["endSec"]
            if _SENTENCE_END_RE.search(prev["word"]) or gap >= 0.8:
                segments.append(
                    {
                        "startSec": cur_words[0]["startSec"],
                        "endSec": cur_words[-1]["endSec"],
                        "text": " ".join(w["word"] for w in cur_words),
                        "words": cur_words,
                    }
                )
                cur_words = []
        cur_words.append(word)
        if idx == len(aligned) - 1 and cur_words:
            segments.append(
                {
                    "startSec": cur_words[0]["startSec"],
                    "endSec": cur_words[-1]["endSec"],
                    "text": " ".join(w["word"] for w in cur_words),
                    "words": cur_words,
                }
            )

    last_end = aligned[-1]["endSec"] if aligned else 0.0
    total_dur = round(max(last_end, float(duration_sec or last_end)), 3)
    return {
        "language": language,
        "durationSec": total_dur,
        "segments": segments,
    }


def summarize_transcript(doc: dict[str, Any], large_gap_sec: float = 4.0) -> dict[str, Any]:
    """Compute word count, duration, speaking WPM, tail gap, and large pause warnings."""
    words = [
        w
        for seg in doc.get("segments", [])
        for w in seg.get("words", [])
        if str(w.get("word", "")).strip()
    ]
    word_count = len(words)
    duration_sec = round(float(doc.get("durationSec") or (words[-1]["endSec"] if words else 0.0)), 3)
    wpm = round((word_count / (duration_sec / 60.0)), 1) if duration_sec > 0 else 0.0
    tail_gap_sec = (
        round(max(0.0, duration_sec - float(words[-1]["endSec"])), 3) if words else duration_sec
    )

    large_gaps: list[dict[str, Any]] = []
    for i in range(1, word_count):
        gap = float(words[i]["startSec"]) - float(words[i - 1]["endSec"])
        if gap > large_gap_sec:
            large_gaps.append(
                {
                    "gapSec": round(gap, 3),
                    "beforeWord": words[i]["word"],
                    "atSec": round(float(words[i]["startSec"]), 3),
                }
            )

    return {
        "wordCount": word_count,
        "durationSec": duration_sec,
        "wpm": wpm,
        "tailGapSec": tail_gap_sec,
        "largeGaps": large_gaps,
    }
