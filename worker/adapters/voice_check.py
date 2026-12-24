"""Compare what a transcriber hears in a finished video with what the script says."""

import difflib
import pathlib
import re
import unicodedata
from collections import Counter
from typing import Any

from adapters.env import WorkerError
from adapters.transcribe import load_whisper

# Hindi letters that sound alike share one Latin letter
_DEVANAGARI_SOUNDS = dict(
    zip(
        "कखगघङचछजझञटठडढणतथदधनपफबभमरलवशषस",
        "kkggnccjjnttddnttddnpfbbmrlvsss",
        strict=True,
    )
) | {"ं": "n", "ँ": "n"}
_DEVANAGARI = re.compile("[\u0900-\u097f]")
_PUNCTUATION = " .,!?;:…।'\"“”‘’()[]—–-"


def sound_key(word: str) -> str:
    """Reduce a word to its consonants, so "data" and "डेटा" compare as equal.

    Transcribers often write a word in the other script, and disagree on vowels.
    """
    text = unicodedata.normalize("NFD", word.casefold())
    if _DEVANAGARI.search(text):
        key = "".join(_DEVANAGARI_SOUNDS.get(ch, ch if ch.isdecimal() else "") for ch in text)
    elif re.search("[a-z]", text):
        text = text.replace("ch", "C").replace("ph", "f").replace("sh", "s")
        text = re.sub("c(?=[eiy])", "s", text).translate(str.maketrans("cqwz", "kkvj"))
        text = text.replace("x", "ks").replace("C", "c")
        key = re.sub("[^bcdfgjklmnprstv0-9]", "", text)
    else:
        # Other scripts have no table here, so compare their letters as they are
        key = "".join(ch for ch in text if ch.isalnum())
    return re.sub(r"(\D)\1+", r"\1", key)


def compare_line(said: str, heard: str) -> tuple[list[str], int]:
    """List the words of a line that are mostly missing from what was heard, and count the rest."""
    words = said.split()
    keys = [sound_key(word) for word in words]
    target = "".join(keys)
    heard_key = "".join(sound_key(word) for word in heard.split())
    matched = [False] * len(target)
    matcher = difflib.SequenceMatcher(None, target, heard_key, autojunk=False)
    for block in matcher.get_matching_blocks():
        matched[block.a : block.a + block.size] = [True] * block.size

    doubtful = []
    clear = 0
    start = 0
    for word, key in zip(words, keys, strict=True):
        # One consonant says too little to judge
        if len(key) >= 2:
            if sum(matched[start : start + len(key)]) <= len(key) / 2:
                doubtful.append(word.strip(_PUNCTUATION))
            else:
                clear += 1
        start += len(key)
    return doubtful, clear


def check_voice(
    lines: list[dict[str, Any]],
    audio_path: pathlib.Path,
    model_size: str,
    language: str | None = None,
) -> dict[str, Any]:
    """Transcribe the whole file once, then compare each line with the words heard in it."""
    if not audio_path.is_file():
        raise WorkerError("NO_AUDIO", f"File not found: {audio_path}", "Render the video first.")
    model = load_whisper(model_size)
    spoken = Counter(line["language"].split("-")[0] for line in lines if line.get("language"))
    options: dict[str, Any] = {
        "language": language or (spoken.most_common(1)[0][0] if spoken else None),
        "word_timestamps": True,
        "condition_on_previous_text": False,
    }
    if not any(ch.isdigit() for line in lines for ch in line["said"]):
        # The script spells numbers out, so make the transcriber do the same
        options["suppress_tokens"] = [-1, *_find_number_tokens(model)]

    def listen(**extra: Any) -> list[str]:
        segments, info = model.transcribe(str(audio_path), **options, **extra)
        options["language"] = info.language
        words = [word for segment in segments for word in segment.words or []]
        return [
            " ".join(
                word.word.strip()
                for word in words
                if line["startSec"] - 0.15 <= (word.start + word.end) / 2 <= line["endSec"] + 0.2
            )
            for line in lines
        ]

    heard = listen(beam_size=2)
    results = [compare_line(line["said"], text) for line, text in zip(lines, heard, strict=True)]
    # Transcribers sometimes skip a whole sentence, so give badly heard lines a second try alone
    retry = [i for i, (doubtful, clear) in enumerate(results) if doubtful and len(doubtful) >= clear]
    if retry:
        clips = [lines[i][edge] for i in retry for edge in ("startSec", "endSec")]
        again = listen(beam_size=5, clip_timestamps=clips)
        for i in retry:
            result = compare_line(lines[i]["said"], again[i])
            if len(result[0]) < len(results[i][0]):
                heard[i], results[i] = again[i], result
    return {
        "language": options["language"],
        "lines": [
            {"heard": text, "doubtfulWords": doubtful}
            for text, (doubtful, _) in zip(heard, results, strict=True)
        ],
    }


def _find_number_tokens(model: Any) -> list[int]:
    tokenizer = model.hf_tokenizer
    end_of_text = tokenizer.token_to_id("<|endoftext|>")
    number = re.compile("[0-9%$£€₹]")
    return [i for i in range(end_of_text) if number.search(tokenizer.decode([i]))]
