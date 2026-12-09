# Changelog

All notable changes to **AgentRewind** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-09

### Added
- **SHA-256 Content-Addressable Deduplicated Snapshot Vault (`src/core/vault.js`)**:
  - Gzip-compressed blob deduplication across snapshots under `<home>/vaults/<workspaceHash>/`.
  - Atomic JSON manifest and index writes (`.tmp` + `renameSync`) and SHA-256 integrity checks on blob reads.
  - Built-in default ignores (`.git`, `node_modules`, `.DS_Store`, `dist`, `.venv`, `__pycache__`, `.agentrewind`, `Thumbs.db`) plus full `.gitignore` and `.agentrewindignore` support.
  - Delta tracking (`added`, `modified`, `deleted`, `bytesDelta`) and automatic **`DELETION_SURGE`** mass-deletion alert detection.
- **Pure-JS Myers Unified Diff Engine (`src/core/diff.js`)**:
  - Zero-Git standard Unified Diff generation between any two snapshots or between any snapshot and live disk.
  - Graceful binary file handling and optional ANSI terminal coloring.
- **Surgical Time-Travel Restore (`src/core/restore.js`)**:
  - Mandatory automatic `pre-restore` safety checkpoint before touching disk so restores are 100% reversible.
  - Full workspace restore and surgical single-file / prefix / glob restore (`--only`).
  - Strict path-traversal and symlink-escape firewall (`src/core/paths.js`) and `--dry-run` preview mode.
- **Garbage Collection (`src/core/gc.js`)**:
  - Retention pruning (`keepLast`) and unreferenced gzip blob sweeping with exact reclaimed-byte reporting.
- **Standard MCP Server (`src/mcp/`)**:
  - Dual auto-detecting stdio framing (NDJSON & `Content-Length`) with 6 tools (`rewind_checkpoint`, `rewind_list`, `rewind_diff`, `rewind_restore`, `rewind_status`, `rewind_gc`).
- **Native DeepSeek Harness (DSH) Cordis Plugin (`src/dsh/plugin.js` + `cordis.patch.yml`)**:
  - Compatible with both `npm`/`pnpm` and Electron `app.asar` deployments; registers 6 native `rewind_*` tools with `ctx.effect` lifecycle cleanup and zero unauthenticated HTTP routes.
- **Visual Time-Travel Web UI (`src/ui/`)**:
  - Strictly `127.0.0.1` + 256-bit Bearer token (`timingSafeEqual`) + strict `Origin` guard + SSE live updates + interactive timeline, deletion-surge alerts, colorized diff viewer, and one-click Dry-Run / full / per-file surgical restore.
- **Cross-Platform CLI (`bin/agentrewind.js`, `src/cli/`)**:
  - Commands: `checkpoint`, `list`, `status`, `diff`, `restore`, `gc`, `serve`, `ui`, `demo`, `--version`, `--help`.
