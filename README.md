<div align="center">

<img src="docs/assets/banner.svg" alt="AgentRewind — Git-Independent Content-Addressable Time Machine for AI Coding Agents" width="100%" />

<br />

**English** | [简体中文](README.zh-CN.md)

<br />

[![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Linux%20%7C%20Windows-64748B)](.github/workflows/ci.yml)
[![CI](https://github.com/z3377097916-web/agentrewind/actions/workflows/ci.yml/badge.svg)](https://github.com/z3377097916-web/agentrewind/actions/workflows/ci.yml)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20.0.0-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Zero Dependencies](https://img.shields.io/badge/runtime%20dependencies-0-22D3EE)](package.json)
[![No Git Required](https://img.shields.io/badge/git%20required-no-34D399)](docs/ARCHITECTURE.md)
[![MCP Compatible](https://img.shields.io/badge/MCP-2025--03--26-A78BFA)](docs/ARCHITECTURE.md)
[![DSH Plugin](https://img.shields.io/badge/DSH-Native%20Plugin-F472B6)](docs/DSH_PLUGIN.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-34D399)](LICENSE)

<p>
  <strong>Undo rogue AI coding edits in milliseconds — even without Git, and without ever clobbering your own uncommitted work.</strong><br />
  A zero-dependency <strong>SHA-256 content-addressable snapshot vault</strong> with a <strong>pure-JS Unified Diff engine</strong>, <strong>surgical single-file restore</strong>, <strong>automatic <code>pre-restore</code> safety checkpoints</strong>, <strong><code>DELETION_SURGE</code> alerts</strong>, <strong>MCP Server</strong>, <strong>native DeepSeek Harness (DSH) plugin</strong>, and a <strong>local Time-Travel Web UI</strong>.
</p>

</div>

---

## Why AgentRewind?

AI coding agents (`Claude Code`, `Codex CLI`, `Gemini CLI`, `DeepSeek Harness`, `Cursor`, `Kimi`, `Grok`) are extraordinarily productive — right up until one misunderstands a prompt and deletes three modules or rewrites working authentication logic.

Relying purely on Git as your safety net breaks down fast:
- **Non-Git workspaces have zero rollback**: prototypes, config folders, data scripts, and scratch projects cannot run `git checkout` at all.
- **Dirty Git repos are fragile**: `git reset --hard` or `git clean -fd` wipes out *your own* uncommitted human edits right alongside the agent's mistake.
- **Temporary checkpoints pollute `.git`**: creating dozens of WIP commits clutters branches, triggers hooks, and slows down PR review.
- **Mass deletions go unnoticed**: an agent silently deleting half of `src/` can slip past a quick glance until tests explode.

**AgentRewind solves all of this in one zero-dependency package** that works simultaneously as:
1. A **standard MCP Server** (`Claude Code`, `Codex`, `Gemini CLI`, `Cursor`, `Antigravity`, `Windsurf`, `Cline`)
2. A **native DeepSeek Harness (`dsh`) Cordis Plugin** (`dsh plugin add`)
3. A **standalone cross-platform CLI & secure Local Time-Travel Web UI** (`agentrewind`)

### Comparison

| Capability | Plain `git stash / reset` | Editor Local History | **AgentRewind** |
| :--- | :---: | :---: | :---: |
| **Works in Non-Git Workspaces** | ❌ | ⚠️ IDE-locked | ✅ **100% Git-Independent** |
| **Zero `.git` History Pollution** | ❌ | ✅ | ✅ **External SHA-256 Vault** |
| **SHA-256 + Gzip Content Deduplication** | ✅ | ❌ | ✅ **Identical blobs stored once** |
| **Pure-JS Unified Diff (No `git` Binary)** | ❌ | ⚠️ Proprietary UI | ✅ **Myers Diff + Binary-Safe** |
| **Surgical `--only` File/Prefix Restore** | ⚠️ Manual checkout | ⚠️ Single file only | ✅ **File, Prefix, or Glob** |
| **Automatic Reversible `pre-restore` Checkpoint** | ❌ | ❌ | ✅ **Always reversible** |
| **Real-Time `DELETION_SURGE` Alert Guard** | ❌ | ❌ | ✅ **Flags sudden mass wipes** |
| **Native MCP Server + Native DSH Plugin** | ❌ | ❌ | ✅ **6 `rewind_*` Tools** |
| **Runtime Dependencies** | Git binary | Heavy IDE | ✅ **0 dependencies** |

---

## 30-Second Quick Start

### 1. Clone & Run the 5-Second Zero-Key Non-Git Demo

Verify the entire time-machine pipeline locally with **zero API keys and zero Git setup** (baseline snapshot → rogue AI deletes 3 files & corrupts code → `DELETION_SURGE` alert → pure-JS Unified Diff → surgical `--only` restore preserving human edits → full workspace restore with intact binary assets):

```bash
git clone https://github.com/z3377097916-web/agentrewind.git
cd agentrewind
node bin/agentrewind.js demo
```

Optional global CLI link (no `npm install` required — **0 runtime dependencies**):

```bash
npm link
agentrewind --version
```

### 2. Connect to Any MCP Client (`Claude Code`, `Codex`, `Gemini CLI`, `Cursor`, `Antigravity`)

Add AgentRewind to your MCP configuration:

```json
{
  "mcpServers": {
    "agentrewind": {
      "command": "node",
      "args": ["/path/to/agentrewind/bin/agentrewind.js", "serve"]
    }
  }
}
```

The MCP server (`agentrewind serve`) auto-detects both **NDJSON** and **`Content-Length`** stdio framing seamlessly.

### 3. Install as a Native DeepSeek Harness (`dsh`) Plugin

```bash
dsh plugin --profile web add github:z3377097916-web/agentrewind
```

Restart DSH and your agent immediately gains 6 native `rewind_*` tools (`rewind_checkpoint`, `rewind_list`, `rewind_diff`, `rewind_restore`, `rewind_status`, `rewind_gc`) with **zero unauthenticated HTTP routes** mounted in DSH. See [docs/DSH_PLUGIN.md](docs/DSH_PLUGIN.md).

---

## Live Demo Preview

<div align="center">
  <img src="docs/assets/terminal-demo.svg" alt="AgentRewind Terminal Demo" width="96%" />
</div>

### Everyday CLI Commands

```bash
# 1. Take a deduplicated snapshot before asking an AI to refactor
agentrewind checkpoint "before-auth-refactor"

# 2. Check live drift & DELETION_SURGE warnings
agentrewind status

# 3. Inspect pure-JS colored Unified Diff (snapshot vs live disk, or snapA vs snapB)
agentrewind diff latest
agentrewind diff snap_20261209_... --file src/auth.js

# 4. Preview restore plan without writing a byte
agentrewind restore snap_20261209_... --dry-run

# 5. Surgically restore ONLY one file or folder (keeps your other edits intact!)
agentrewind restore snap_20261209_... --only src/auth.js

# 6. Full workspace rollback (auto-saves a pre-restore safety checkpoint first!)
agentrewind restore snap_20261209_...

# 7. Launch secure Visual Time-Travel Web UI (127.0.0.1 + 256-bit Bearer token + SSE)
agentrewind ui

# 8. Prune old snapshots and sweep orphaned gzip blobs
agentrewind gc --keep 20
```

---

## Architecture

<div align="center">
  <img src="docs/assets/architecture.svg" alt="AgentRewind Architecture" width="100%" />
</div>

Read the full engineering breakdown in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## MCP & DSH Tools Reference (6 Tools)

| Tool | Parameters | Description |
| :--- | :--- | :--- |
| `rewind_checkpoint` | `label?`, `cwd?` | Take an instant SHA-256 deduplicated snapshot; detects `DELETION_SURGE` mass deletions. |
| `rewind_list` | `limit?`, `cwd?` | List checkpoint timeline with `+added / ~modified / -deleted` deltas, `pre-restore` markers, and alerts. |
| `rewind_diff` | `from_id`, `to_id?`, `file?`, `cwd?` | Compute pure-JS Unified Diff between two snapshots or between a snapshot and live disk. |
| `rewind_restore` | `snapshot_id`, `only?`, `dry_run?`, `delete_extra?`, `cwd?` | Restore full workspace or surgical paths with automatic `pre-restore` safety checkpoint & path-traversal defense. |
| `rewind_status` | `cwd?` | Show live added/modified/deleted files, `DELETION_SURGE` warnings, and vault deduplication stats. |
| `rewind_gc` | `keep_last?`, `dry_run?`, `cwd?` | Prune older checkpoints and sweep unreferenced gzip blobs, reporting exact reclaimed bytes. |

---

## Visual Time-Travel Web UI (`agentrewind ui`)

Run `agentrewind ui` inside any workspace to launch a local, zero-dependency Time-Travel Console:
- **Strictly `127.0.0.1`** with a per-session **256-bit random Bearer token** verified via `crypto.timingSafeEqual`
- **Strict `Origin` validation** blocking third-party cross-origin browser requests (CSRF protection) and strict CSP headers
- **Live SSE stream** updating timeline, vault deduplication savings, and red **`DELETION_SURGE`** alert banners in real time
- **Interactive colorized Unified Diff viewer** with one-click **Dry-Run**, **Restore Snapshot**, and per-file **Restore File** buttons

---

## Programmatic JavaScript / TypeScript API

```js
import { AgentRewindEngine } from 'agentrewind'

const engine = new AgentRewindEngine()
const snap = engine.checkpoint({ cwd: './my-folder', label: 'clean-baseline' })

// ... AI agent edits files ...

const diff = engine.diff({ cwd: './my-folder', fromId: snap.id })
console.log(diff.summary, diff.unified)

// Surgical rollback with automatic pre-restore safety checkpoint
const restored = engine.restore({
  cwd: './my-folder',
  snapshotId: snap.id,
  only: 'src/auth.js',
})
console.log('Safety checkpoint:', restored.safetyCheckpointId)
```

Full TypeScript declarations are bundled in [types/index.d.ts](types/index.d.ts).

---

## Security & Testing

- **Zero Runtime Dependencies**: verified in `package.json` (`0` dependencies).
- **Path Traversal & Symlink Firewall**: rejects `..`, absolute/drive paths, NUL bytes, and symlink escapes before touching disk.
- **Integrity-Checked Blobs & Atomic Writes**: SHA-256 re-verified on every restore; `.tmp` + `renameSync` everywhere.
- **Cross-Platform Automated Test Suite**: run `npm test` (`node --test`) on macOS, Linux, or Windows.

See [SECURITY.md](SECURITY.md), [CONTRIBUTING.md](CONTRIBUTING.md), [examples/workflow.md](examples/workflow.md), and [CHANGELOG.md](CHANGELOG.md).

## License

MIT © [z3377097916-web](https://github.com/z3377097916-web)
