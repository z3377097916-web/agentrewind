# AgentRewind Architecture

<div align="center">
  <img src="assets/architecture.svg" alt="AgentRewind Architecture" width="100%" />
</div>

## Design Philosophy

AI coding agents (Claude Code, Codex CLI, Gemini CLI, DeepSeek Harness, Cursor, Kimi, Grok) frequently perform multi-file refactors across:
- **Non-Git directories** (quick prototypes, data-science notebooks, config folders, Scratch directories), where `git checkout` does not exist at all.
- **Dirty Git repositories** with valuable uncommitted human edits, where running `git reset --hard` or `git clean -fd` destroys your own work along with the agent's mistake — and polluting `.git` with dozens of temporary commits breaks clean PR history.

**AgentRewind** solves both with a **zero-dependency, Git-independent content-addressable snapshot engine** built purely on Node.js standard modules (`node:crypto`, `node:zlib`, `node:fs`, `node:http`).

---

## 1. Content-Addressable Deduplicated Vault (`src/core/vault.js`)

Every workspace is mapped deterministically to an isolated vault under `~/.agentrewind/vaults/<workspaceHash>/` (overrideable via `AGENTREWIND_HOME` or `--home`):

```text
~/.agentrewind/vaults/<sha256(realpath(cwd))[0..16]>/
├── index.json                  # Atomic chronological timeline index
├── snapshots/
│   ├── snap_20261209_...json   # Atomic per-snapshot manifest (tree, delta, alerts)
│   └── ...
└── blobs/
    ├── a3/
    │   └── a3f9...8c12.gz      # Gzip-compressed raw file bytes keyed by SHA-256
    └── ...
```

### Key Properties
- **True Deduplication**: Before writing a blob, AgentRewind checks `blobs/<sha[0..1]>/<sha>.gz`. Identical files across 100 snapshots are stored **once**, dramatically reducing disk usage.
- **Crash-Safe Atomic Writes**: Every JSON manifest, index file, and gzip blob is written to a sibling `.tmp.<pid>.<rand>` file and atomically moved via `renameSync`.
- **Integrity Verification on Read**: Every `readBlob()` decompresses the blob and re-hashes the raw bytes against the expected SHA-256 digest before a restore touches disk.
- **Symlink & Ignore Safety**: Workspace scans skip symlinks (`dirent.isSymbolicLink()`) to avoid infinite loops and out-of-workspace reads. Default ignores exclude `.git`, `node_modules`, `.DS_Store`, `dist`, `.venv`, `__pycache__`, `.agentrewind`, and `Thumbs.db`, while dynamically honoring root and nested `.gitignore` and `.agentrewindignore` patterns.

---

## 2. Deletion-Surge Detection (`computeDeltaAndAlerts`)

Both `checkpoint()` and live `status()` compare the current file map against the previous checkpoint and emit a structured `DELETION_SURGE` alert (`severity: "high"`) whenever:
- At least `3` files AND `>= 30%` of previously tracked files disappear in one step, OR
- At least `10` tracked files are deleted at once, OR
- All tracked files (`>= 2`) are wiped out completely.

Alerts surface immediately in CLI output, MCP tool responses, DSH tool summaries, and a prominent red warning banner in the Time-Travel Web UI.

---

## 3. Pure-JS Myers Unified Diff Engine (`src/core/diff.js`)

Instead of shelling out to `git diff`, AgentRewind implements Myers O(ND) shortest edit script diffing directly in JavaScript:
- **Fast Prefix/Suffix Trimming**: Identical leading and trailing lines are skipped in $O(n)$ before entering Myers search.
- **Pathological Input Bound**: If edit distance exceeds `2500`, it safely degrades to a bounded replace hunk rather than exhausting memory.
- **Binary Awareness**: Files containing NUL bytes (`0x00`) or high non-printable control-byte ratios are marked `binary: true` and rendered cleanly as `Binary files a/... and b/... differ`.
- **Flexible Targets**: Diff any two historical snapshots (`snapA -> snapB`) OR diff any snapshot against live disk (`snapA -> live`), optionally scoped to a single file, directory prefix, or glob.

---

## 4. Surgical Time-Travel Restore (`src/core/restore.js`)

Restoring a workspace follows a strict 6-stage safety pipeline:
1. **Path Traversal Firewall (`src/core/paths.js`)**: Rejects empty paths, NUL bytes, absolute paths, Windows drive prefixes, `..` segments, and any symlink ancestor escaping the workspace root across BOTH snapshot manifests and `--only` filters.
2. **Plan Computation**: Compares live files against target snapshot (scoped by `--only` when provided) into `toRestore`, `toDelete`, and `unchanged`. If `dryRun: true`, returns immediately without side effects.
3. **Blob Pre-Verification**: Reads and SHA-256 verifies **every** blob required for the restore before touching disk.
4. **Automatic Pre-Restore Safety Checkpoint**: Takes a `kind: "pre-restore"` checkpoint of the live workspace before modifying a single byte — making every restore 100% undoable!
5. **Atomic File Materialization**: Writes each restored file via `.tmp` + `renameSync`, preserving POSIX file permissions.
6. **Scoped Extra-File Cleanup**: Deletes extra files only inside the active `--only` scope (or whole workspace on full restore) and prunes newly empty parent directories without ever touching the workspace root.

---

## 5. Garbage Collection (`src/core/gc.js`)

`gc({ keepLast })` retains the newest `keepLast` snapshots, builds the exact union of SHA-256 hashes referenced by retained manifests, deletes pruned snapshot manifests and unreferenced `.gz` blobs, cleans empty shard directories, atomically rewrites `index.json`, and returns exact reclaimed bytes.

---

## 6. Protocol & UI Surfaces

| Surface | Module | Key Engineering Guarantees |
| :--- | :--- | :--- |
| **MCP Server** | `src/mcp/{protocol,tools,server}.js` | Dual auto-detecting stdio framing (NDJSON & `Content-Length`), MCP `2025-03-26`, 6 `rewind_*` tools |
| **DSH Plugin** | `src/dsh/plugin.js` | Native Cordis plugin (`inject = ['tools']`), `npm` + Electron `app.asar` loader, `ctx.effect` cleanup, zero unauthenticated HTTP routes |
| **Time-Travel UI** | `src/ui/{server.js,dashboard.html}` | Strict `127.0.0.1` bind, 256-bit Bearer token (`timingSafeEqual`), strict `Origin` check, CSP headers, SSE live stream, locked to launch workspace |
| **CLI** | `bin/agentrewind.js`, `src/cli/` | Cross-platform macOS/Linux/Windows, `shell: false` everywhere, `--json` automation mode |
