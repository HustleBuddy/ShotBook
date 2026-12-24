"""Unified Python worker CLI invoked by the Shotbook TypeScript CLI over JSON stdio."""

import argparse
import json
import pathlib
import sys

from adapters.env import WorkerError


def main() -> int:
    parser = argparse.ArgumentParser(prog="shotbook_worker")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_tts = sub.add_parser("tts")
    p_tts.add_argument("--script", required=True)
    p_tts.add_argument("--out", required=True)
    p_tts.add_argument("--words")
    p_tts.add_argument("--provider", default="edge")
    p_tts.add_argument("--voice")
    p_tts.add_argument("--rate", default="+0%")
    p_tts.add_argument("--model")
    p_tts.add_argument("--language")

    # The checked story arrives as JSON on stdin
    p_story = sub.add_parser("story")
    p_story.add_argument("--out", required=True)
    p_story.add_argument("--words", required=True)
    p_story.add_argument("--cache", required=True)

    p_tr = sub.add_parser("transcribe")
    p_tr.add_argument("--audio", required=True)
    p_tr.add_argument("--out", required=True)
    p_tr.add_argument("--model", default="base")
    p_tr.add_argument("--language")
    p_tr.add_argument("--device")
    p_tr.add_argument("--threads", type=int)

    # The lines to compare arrive as JSON on stdin
    p_vc = sub.add_parser("voice-check")
    p_vc.add_argument("--audio", required=True)
    p_vc.add_argument("--model", required=True)
    p_vc.add_argument("--language")

    p_tg = sub.add_parser("tighten")
    p_tg.add_argument("--audio", required=True)
    p_tg.add_argument("--out-audio", required=True)
    p_tg.add_argument("--out-words", required=True)
    p_tg.add_argument("--transcript")
    p_tg.add_argument("--out-video")
    p_tg.add_argument("--fps", type=float, default=30.0)

    p_st = sub.add_parser("stock")
    p_st.add_argument("--query", required=True)
    p_st.add_argument("--out", required=True)
    p_st.add_argument("--orientation", default="landscape")

    args = parser.parse_args()
    try:
        if args.cmd == "tts":
            from adapters.tts import synthesize_tts

            data = synthesize_tts(
                pathlib.Path(args.script),
                pathlib.Path(args.out),
                provider=args.provider,
                voice=args.voice,
                rate=args.rate,
                words_out_path=pathlib.Path(args.words) if args.words else None,
                model=args.model,
                language=args.language,
            )
        elif args.cmd == "story":
            from adapters.story import build_story_voice

            data = build_story_voice(
                json.loads(sys.stdin.buffer.read().decode("utf8")),
                pathlib.Path(args.out),
                pathlib.Path(args.words),
                pathlib.Path(args.cache),
            )
        elif args.cmd == "transcribe":
            from adapters.transcribe import transcribe_audio

            data = transcribe_audio(
                pathlib.Path(args.audio),
                pathlib.Path(args.out),
                model_size=args.model,
                language=args.language,
                device=args.device,
                cpu_threads=args.threads,
            )
        elif args.cmd == "voice-check":
            from adapters.voice_check import check_voice

            data = check_voice(
                json.loads(sys.stdin.buffer.read().decode("utf8"))["lines"],
                pathlib.Path(args.audio),
                model_size=args.model,
                language=args.language,
            )
        elif args.cmd == "tighten":
            from adapters.tighten import tighten_audio

            data = tighten_audio(
                pathlib.Path(args.audio),
                pathlib.Path(args.out_audio),
                pathlib.Path(args.out_words),
                pathlib.Path(args.transcript) if args.transcript else None,
                out_video=pathlib.Path(args.out_video) if args.out_video else None,
                fps=args.fps,
            )
        elif args.cmd == "stock":
            from adapters.stock import fetch_stock_asset

            data = fetch_stock_asset(
                args.query,
                pathlib.Path(args.out),
                orientation=args.orientation,
            )
        else:
            raise WorkerError("UNKNOWN_SUBCOMMAND", f"Unknown command: {args.cmd}")

        print(json.dumps({"ok": True, "data": data}))
        return 0
    except WorkerError as err:
        print(
            json.dumps(
                {
                    "ok": False,
                    "error": {
                        "code": err.code,
                        "message": str(err),
                        **({"hint": err.hint} if err.hint else {}),
                    },
                }
            )
        )
        return 1
    except Exception as exc:
        print(
            json.dumps(
                {
                    "ok": False,
                    "error": {
                        "code": "WORKER_EXCEPTION",
                        "message": str(exc) or exc.__class__.__name__,
                        "hint": "Run `shotbook doctor` to check installed worker dependencies.",
                    },
                }
            )
        )
        return 1
    except Exception as err:
        print(
            json.dumps(
                {
                    "ok": False,
                    "error": {
                        "code": "WORKER_INTERNAL_ERROR",
                        "message": str(err),
                        "hint": "Re-run with `shotbook doctor` or check input files.",
                    },
                }
            )
        )
        return 1


if __name__ == "__main__":
    sys.exit(main())
