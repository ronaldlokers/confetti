@AGENTS.md

## Claude Code

For releases, follow the [release checklist](docs/release-checklist.md) and the Git workflow in AGENTS.md.

- Sonnet leads routine cards and builds them itself, without a builder subagent. Opus is for design, planning and hard bugs (the owner switches with `/model opus`).
- If a card needs design work or hard debugging, say so and suggest `/model opus`.
