# Native DeepSeek Harness (DSH) Plugin Guide

AgentRewind ships as a first-class **DeepSeek Harness (DSH) Cordis plugin**, giving your DSH agent 6 native workspace time-travel tools without spawning an external MCP subprocess or exposing any HTTP port inside DSH.

---

## Installation

Install directly from GitHub via the DSH plugin manager:

```bash
dsh plugin --profile web add github:z3377097916-web/agentrewind
```

Because `package.json` declares:

```json
{
  "dsh": {
    "engines": {
      "dsh": ">=0.2.0-rc.1 <0.3.0"
    },
    "bundle": {
      "patch": "./cordis.patch.yml"
    }
  }
}
```

DSH automatically applies `cordis.patch.yml`, registering the `agentrewind` Cordis host plugin.

---

## Native Tools Registered in DSH (`6 rewind_* tools`)

| Tool Name | Purpose |
| :--- | :--- |
| `rewind_checkpoint` | Take an instant SHA-256 deduplicated workspace snapshot before risky edits; flags `DELETION_SURGE` if sudden mass deletions occur. |
| `rewind_list` | Inspect the checkpoint timeline with `+added / ~modified / -deleted` deltas, `pre-restore` badges, and deduplication savings. |
| `rewind_diff` | Generate a pure-JS Unified Diff between any two snapshots or between a snapshot and live disk (zero Git required). |
| `rewind_restore` | Restore the full workspace or surgically restore comma-separated paths (`only`) with an automatic `pre-restore` safety checkpoint. |
| `rewind_status` | Show live workspace drift and real-time `DELETION_SURGE` alerts relative to the latest checkpoint. |
| `rewind_gc` | Prune older checkpoints (`keep_last`, default 20) and sweep unreferenced gzip blobs to reclaim disk space. |

---

## Packaging & Security Design

1. **Both `npm/pnpm` and Electron `app.asar` Compatible**: `loadHarnessModule('@deepseek-ai/dsh-tools')` attempts direct ESM import first and gracefully falls back to `createRequire(...)` resolution anchored at `process.argv[1]`, `process.argv[2]`, and `process.execPath` so packaged Electron Desktop DSH builds resolve cleanly.
2. **Zero Unauthenticated HTTP Routes**: Unlike plugins that mount open Express/Koa routes onto the DSH server, the AgentRewind DSH plugin registers **only** Cordis `tools` (`inject = ['tools']`). If you want the visual browser UI, run `agentrewind ui` explicitly from your terminal (which binds `127.0.0.1` with a 256-bit Bearer token and strict `Origin` verification).
3. **Clean Hot-Reload & Unload**: Every tool registration disposer is tracked and released inside `ctx.effect(() => () => ...)`.
