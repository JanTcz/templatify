# The templatify plugin

One folder for every coding agent:

- `skills/templatify/SKILL.md` (Agent Skills standard): edit the YAML
  sources, not the generated files; build and check after every change. The
  agent runs the CLI in its shell (`npx -y @jantcz/templatify@0`).
- `claude/` (Claude Code only): a PreToolUse hook that blocks an edit to a file
  templatify generated and names its source.

| Agent | Manifest | Install |
|---|---|---|
| Claude Code | `.claude-plugin/plugin.json` (skill and hook) | `/plugin marketplace add JanTcz/marketplace`, then `/plugin install templatify@jantcz` |
| Codex | `.codex-plugin/plugin.json` (skill) | `codex plugin marketplace add JanTcz/marketplace`, then enable `templatify@jantcz` |
| Others | none | copy `skills/templatify/` into the agent's skills folder |
