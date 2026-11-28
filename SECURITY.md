# Security policy

Shotbook runs media pipelines, headless browser renders, external API adapters, and a local dashboard on a user's machine, so we take security reports seriously.

## Supported versions

Shotbook is in early development, so only `main` and the latest release receive security fixes.

| Version | Supported |
| --- | --- |
| `main` and the latest release | Yes |
| Anything older | No |

## Reporting a vulnerability

Please don't open a public issue, pull request, or discussion for a security problem.

Submit a private report via [GitHub Security Advisories](https://github.com/HustleBuddy/ShotBook/security/advisories/new) (or contact [Sagar](https://github.com/HustleBuddy) via GitHub). Include:

- What you found and which part it's in: CLI, scene compiler/HTML renderer, media worker, local dashboard, MCP server, or install scripts
- Steps to reproduce it and the version you used (`shotbook --version`, OS)
- What an attacker could achieve (for example, arbitrary file read/write via untrusted scene input, HTML/XSS escape during headless rendering, or secret leakage)

We'll reply within 3 working days to confirm receipt and keep you updated until a fix ships. Once fixed, we'll credit you in the changelog unless you prefer to stay anonymous.

## What counts

These are in scope, for example:

- Path traversal or arbitrary file access when compiling projects, fetching stock media, or loading assets
- Command injection through filenames, transcript strings, or scene fields passed to FFmpeg / HyperFrames / media workers
- Secret exposure (`PEXELS_API_KEY`, `TTS_API_KEY`, cloud tokens) in logs, `--json` output, manifests, or rendered artifacts
- Local dashboard or MCP server accepting untrusted remote requests outside `127.0.0.1`
- Tampering with CLI install scripts or release checksum verification
