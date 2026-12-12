# Shotbook plugin for Claude Code

Generated folder: the skill under `skills/shotbook/` is a copy of the repo's [`skills/shotbook/`](../../skills/shotbook/SKILL.md). Edit the source there, then run `bun run sync:plugin`. A test fails if the two drift.

Install:

```text
/plugin install shotbook --marketplace HustleBuddy/ShotBook
```

The skill drives the `shotbook` CLI, which you install yourself with `npm i -g shotbook`. See the [main README](../../README.md) for requirements.
