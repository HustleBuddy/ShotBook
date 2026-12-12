# Contributing

This doc covers how to set up Shotbook, make a change, and get a PR merged. It's aimed at making your first contribution feel straightforward.

---

## What you need

| Tool | For |
| --- | --- |
| [Bun](https://bun.sh) 1.4+ and Node.js 22+ | CLI, TypeScript packages, tests, Biome, and HyperFrames |
| Python 3.10+ | Media worker (`faster-whisper`, optional `edge-tts`, stock/TTS adapters) |
| FFmpeg | Audio tightening, `ebur128` loudness checks, captions, and video muxing |
| [HyperFrames](https://github.com/heygen-com/hyperframes) | Rendering HTML/CSS/GSAP compositions to frames and MP4 |

## Set up

```bash
git clone https://github.com/HustleBuddy/ShotBook.git
cd ShotBook
bun install
```

## Run checks

```bash
bun test             # TypeScript unit, alignment, and audio DSP tests
bun run typecheck    # TypeScript across every workspace
bun run lint         # Biome formatting and lint rules
bun run cli --help   # Run the CLI from source
```

If touching the Python worker adapters:

```bash
pytest worker/
```

---

## Where things live

```text
cli/         shotbook CLI (TypeScript on Bun)
shared/      Original scene schemas, design tokens, transcript & JSON error contracts
engine/      Shotbook scene compiler, HyperFrames builder, storyboard & audio verifier
worker/      Python adapters: Whisper transcription, tighten, Edge TTS / BYOK TTS, stock
dashboard/   Local storyboard and brand preview UI (SvelteKit on 127.0.0.1)
starters/    Zero-edit sample projects (shotbook init)
skills/      The shotbook agent skill (shotbook skill)
scripts/     Build and release helpers
docs/        Product and engineering docs
site/        Landing page and user guide (shotbook.com)
```

More detail is in [docs/architecture.md](docs/architecture.md).

---

## Making a change

1. **Small PRs.** One idea per PR.
2. **Write original code.** Every module, template, and sound synthesis helper must be original work authored for Shotbook — never paste code from other video kits.
3. **Update the docs** in the same PR if CLI commands, flags, scene schemas, or behavior change.
4. **Add tests** for logic such as phrase-to-word alignment, schema validation, PCM peak detection, loudness parsing, stock license filtering, and CLI `--json` contracts.
5. **Never commit personal assets or secrets.** Keep test fixtures synthetic and small inside `tests/fixtures/` or `starters/`.
6. **Run checks** (`bun test`, `bun run typecheck`, `bun run lint`) before pushing.

### Style

- Biome formats and lints JS/TS. Follow standard PEP 8 / Ruff formatting in Python `worker/`.
- Name things for what they are (`wordStartSec`, `sceneDurationMs` instead of `ws`, `sd`).
- Write boring, readable code. See [docs/dx-principles.md](docs/dx-principles.md#part-2-building-shotbook).
- User-facing copy and errors follow [docs/writing-style.md](docs/writing-style.md).

### Commits and PRs

- Commit messages use the imperative mood and stay short: `"Add storyboard grid flag"` rather than `"Added storyboard grid flag"`.
- A PR description says **what** changed, **why**, and **how you tested it**.

---

## PR checklist

- [ ] Code and templates are 100% original to Shotbook
- [ ] Someone new could understand this change in five minutes
- [ ] Errors say what happened, why, and what to do next
- [ ] No new flag or config field that could be a sensible default instead
- [ ] No API keys, personal media, or real brand assets in code or fixtures
- [ ] Docs and `skills/shotbook/` updated if behavior changed (then `bun run sync:plugin`)
- [ ] Tests and lint pass

## Decisions

If your change makes a choice that's hard to undo, add an entry to [docs/decisions.md](docs/decisions.md).

## Security issues

Don't open a public issue. Report privately via [GitHub Security Advisories](https://github.com/HustleBuddy/ShotBook/security/advisories/new), as [SECURITY.md](SECURITY.md) explains.

## Code of conduct

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## License

Shotbook is under the [MIT License](LICENSE), copyright [Sagar](https://github.com/HustleBuddy). By submitting a pull request, you agree that your contribution is licensed under the MIT License.
