# agy-hud

A zero-dependency Node.js statusline HUD for Google Antigravity CLI (`agy`), inspired by [`claude-hud`](https://github.com/jarrodwatts/claude-hud).

```text
[Gemini Neon (High)] │ agy-hud git:(main* ↑2 ↓1 [+52 -3]) │ ⏱ 4m │ out: 96.4 tok/s
Context ████░░░░░░ 38% │ Usage █░░░░░░░░░ 13% (resets in 4h 31m)
1 AGENTS.md | 2 rules | 3 MCPs | 1 hooks
◐ run_command: node --test | ✓ read_file ×11 | ✓ write_file ×4
✓ MCPs (1): github
◐ Code Researcher [flash]: Inspect render pipeline (12s)
▸ Add CLI wrapper and e2e tests (3/4)
~render.mjs(+12 -3)  +quota.mjs(+40)  ?2
```

## Features

- **Expanded & compact layouts** with responsive bar widths (`10` / `6` / `4` blocks) and separator-aware wrapping
- **Model badge, project directory & full git status:** branch, dirty `*`, ahead/behind (`↑`/`↓`), aggregate line diffs (`[+A -D]`), and per-file diff stats
- **Context window bar:** color thresholds (`<70%` green, `≥70%` yellow, `≥85%` red) with critical token breakdown (`in` / `cache`) at `≥85%`
- **Quota bar:** reads `agy`'s native `model.quota_bucket` and `quota` payload (`gemini-5h`, `gemini-weekly`, `3p-5h`, `3p-weekly`) with reset countdowns
- **Live session activity (parsed from `transcript.jsonl`):**
  - Running and completed tool counts
  - Invoked MCP servers
  - Active and recently completed subagents (`invoke_subagent`)
  - Checklist/todo progress (`update_steps`)
  - Session duration, streaming-aware output speed (`tok/s`), and compaction count
- **Environment config counts:** `AGENTS.md` / `GEMINI.md` / `CLAUDE.md`, rules, MCP servers, and hooks
- **Zero external dependencies:** pure Node.js ESM (Node 20+)

## Setup

1. Clone this repository and ensure the entrypoint is executable:

```bash
git clone https://github.com/goldengod503/agy-hud.git
chmod +x /path/to/agy-hud/agy-hud
```

2. Enable it inside Antigravity CLI (`agy`):

```text
/statusline /path/to/agy-hud/agy-hud
```

Or add it to `~/.gemini/antigravity-cli/settings.json`:

```json
{
  "statusLine": {
    "type": "command",
    "command": "/path/to/agy-hud/agy-hud",
    "enabled": true,
    "padding": 0,
    "stack_with_default": false
  }
}
```

Set `"stack_with_default": true` to keep Antigravity's built-in status bar above `agy-hud`.

## Configuration

Defaults live in [config.json](config.json) using a `claude-hud`-compatible schema. Optional overrides are deep-merged in order from:

1. `./config.json`
2. `~/.gemini/antigravity-cli/agy-hud.json`
3. `$AGY_HUD_CONFIG`

Key defaults:
- `lineLayout`: `"expanded"` (`"compact"` also supported)
- `showSeparators`: `false`
- `display.autoCompactWindow`: `null` (uses `agy`'s native `context_window.used_percentage`; set a numeric token count to cap manually)
- `display.hyperlinks`: `false` (opt-in OSC-8 links)

## Testing & Debugging

Run the built-in Node test suite:

```bash
node --test
```

To inspect the raw JSON payload `agy` pipes to `stdin`:

```bash
AGY_HUD_DEBUG=1 /path/to/agy-hud/agy-hud
```

When `AGY_HUD_DEBUG=1` is set, the raw payload is written to `/tmp/agy-hud-last-stdin.json`.

## License

[MIT](LICENSE)
