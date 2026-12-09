/**
 * AgentRewind 跨平台 CLI 入口。
 * 命令：checkpoint | list | status | diff | restore | gc | serve | ui | demo | --version | --help
 */

import { spawn } from 'node:child_process'
import { colorizeUnifiedDiff } from '../core/diff.js'
import { AgentRewindEngine, runDemo } from '../core/engine.js'
import { startMcpServer } from '../mcp/server.js'
import { startTimeTravelUi } from '../ui/server.js'
import { formatBytes, formatDelta, formatDemoReport, formatTimestamp } from './format.js'

export const VERSION = '1.0.0'

function printHelp(stdout) {
  stdout.write(`AgentRewind v${VERSION} — Git-Independent Content-Addressable Time Machine for AI Coding Agents

Usage:
  agentrewind <command> [arguments] [options]

Commands:
  checkpoint [label]                  Take an instant SHA-256 deduplicated workspace snapshot
  list [--limit <n>]                  Show snapshot timeline with deltas and DELETION_SURGE alerts
  status                              Show live modified/added/deleted files since last checkpoint
  diff <snapId> [toId] [--file <p>]   Show pure-JS Unified Diff (omit toId to diff against live disk)
  restore <snapId> [options]          Time-travel restore (auto-creates pre-restore safety checkpoint)
    --only <path>                     Surgical single-file / prefix / glob restore (repeatable)
    --dry-run                         Preview restore plan without modifying files
    --no-delete                       Keep files added after the target snapshot
  gc [--keep <n>] [--dry-run]         Prune old snapshots & sweep unreferenced gzip blobs (default keep 20)
  serve                               Start standard MCP stdio server (6 rewind_* tools)
  ui [--port <n>] [--no-open]         Launch local 127.0.0.1 Time-Travel Web UI with 256-bit Bearer auth
  demo [--json]                       Run 5-second zero-key non-Git time-machine demo

Global Options:
  --cwd <dir>                         Target workspace directory (default: current directory)
  --home <dir>                        Override vault storage root (default: ~/.agentrewind)
  --json                              Emit machine-readable JSON output
  --no-color                          Disable ANSI color output in diff
  -v, --version                       Print version
  -h, --help                          Show this help message
`)
}

function parseArgs(argv) {
  const positionals = []
  const flags = {
    only: [],
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') {
      flags.help = true
    } else if (arg === '--version' || arg === '-v') {
      flags.version = true
    } else if (arg === '--json') {
      flags.json = true
    } else if (arg === '--dry-run') {
      flags.dryRun = true
    } else if (arg === '--no-delete') {
      flags.deleteExtra = false
    } else if (arg === '--no-color') {
      flags.noColor = true
    } else if (arg === '--no-open') {
      flags.noOpen = true
    } else if (arg === '--cwd' && i + 1 < argv.length) {
      flags.cwd = argv[++i]
    } else if (arg === '--home' && i + 1 < argv.length) {
      flags.home = argv[++i]
    } else if (arg === '--limit' && i + 1 < argv.length) {
      flags.limit = Number.parseInt(argv[++i], 10)
    } else if (arg === '--keep' && i + 1 < argv.length) {
      flags.keep = Number.parseInt(argv[++i], 10)
    } else if (arg === '--file' && i + 1 < argv.length) {
      flags.file = argv[++i]
    } else if (arg === '--port' && i + 1 < argv.length) {
      flags.port = Number.parseInt(argv[++i], 10)
    } else if (arg === '--only' && i + 1 < argv.length) {
      const raw = argv[++i]
      for (const piece of raw.split(',')) {
        if (piece.trim()) flags.only.push(piece.trim())
      }
    } else if (arg.startsWith('--only=')) {
      const raw = arg.slice('--only='.length)
      for (const piece of raw.split(',')) {
        if (piece.trim()) flags.only.push(piece.trim())
      }
    } else if (arg.startsWith('--cwd=')) {
      flags.cwd = arg.slice('--cwd='.length)
    } else if (arg.startsWith('--home=')) {
      flags.home = arg.slice('--home='.length)
    } else if (arg.startsWith('--file=')) {
      flags.file = arg.slice('--file='.length)
    } else if (arg.startsWith('--keep=')) {
      flags.keep = Number.parseInt(arg.slice('--keep='.length), 10)
    } else if (arg.startsWith('--limit=')) {
      flags.limit = Number.parseInt(arg.slice('--limit='.length), 10)
    } else if (arg.startsWith('--port=')) {
      flags.port = Number.parseInt(arg.slice('--port='.length), 10)
    } else {
      positionals.push(arg)
    }
  }

  return { positionals, flags }
}

function tryOpenBrowser(url) {
  try {
    let cmd
    let args
    if (process.platform === 'darwin') {
      cmd = 'open'
      args = [url]
    } else if (process.platform === 'win32') {
      cmd = 'rundll32'
      args = ['url.dll,FileProtocolHandler', url]
    } else {
      cmd = 'xdg-open'
      args = [url]
    }
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', shell: false })
    child.unref()
  } catch {
    // 忽略无桌面环境无法自动打开浏览器的情况
  }
}

export async function runCli(argv = [], io = {}) {
  const stdout = io.stdout || process.stdout
  const stderr = io.stderr || process.stderr
  const { positionals, flags } = parseArgs(argv)

  if (flags.version) {
    stdout.write(`${VERSION}\n`)
    return 0
  }

  const command = positionals[0]
  if (!command || flags.help) {
    printHelp(stdout)
    return 0
  }

  const cwd = flags.cwd || process.cwd()
  const engine = new AgentRewindEngine({ homeDir: flags.home })

  try {
    switch (command) {
      case 'checkpoint':
      case 'snap':
      case 'save': {
        const label = positionals.slice(1).join(' ').trim()
        const snap = engine.checkpoint({ cwd, label })
        if (flags.json) {
          stdout.write(`${JSON.stringify(snap, null, 2)}\n`)
          return 0
        }
        stdout.write(`Checkpoint ${snap.id} ("${snap.label}") saved\n`)
        stdout.write(`  Files: ${snap.stats.fileCount} (${snap.stats.newBlobs} new / ${snap.stats.reusedBlobs} deduplicated blobs)\n`)
        stdout.write(`  Delta: ${formatDelta(snap.delta)} (${formatBytes(snap.delta.bytesDelta)})\n`)
        for (const alert of snap.alerts) {
          stdout.write(`  [!] ALERT ${alert.code}: ${alert.message}\n`)
        }
        return 0
      }

      case 'list':
      case 'ls': {
        const limit = Number.isInteger(flags.limit) ? flags.limit : 25
        const snapshots = engine.list({ cwd, limit })
        const stats = engine.getStats({ cwd })
        if (flags.json) {
          stdout.write(`${JSON.stringify({ workspace: stats.workspace, stats, snapshots }, null, 2)}\n`)
          return 0
        }
        if (snapshots.length === 0) {
          stdout.write(`No checkpoints yet for ${stats.workspace}. Run \`agentrewind checkpoint\` to create one.\n`)
          return 0
        }
        stdout.write(`Workspace: ${stats.workspace}\n`)
        stdout.write(`Vault: ${stats.snapshotCount} snapshot(s), ${stats.uniqueBlobs} unique blob(s), ${formatBytes(stats.diskBlobBytes)} on disk (${Math.round(stats.dedupRatio * 100)}% dedup savings)\n\n`)
        for (const s of snapshots) {
          const tags = []
          if (s.kind === 'pre-restore') tags.push('[pre-restore]')
          if (s.alerts && s.alerts.length > 0) tags.push('[!DELETION_SURGE]')
          stdout.write(`${s.id}  ${formatTimestamp(s.createdAt)}  ${formatDelta(s.deltaSummary)}  "${s.label}" ${tags.join(' ')}\n`)
        }
        return 0
      }

      case 'status': {
        const status = engine.status({ cwd })
        const stats = engine.getStats({ cwd })
        if (flags.json) {
          stdout.write(`${JSON.stringify({ status, stats }, null, 2)}\n`)
          return 0
        }
        stdout.write(`Workspace: ${status.workspace}\n`)
        if (!status.hasCheckpoint) {
          stdout.write(`No checkpoints yet (${status.liveFileCount} tracked files, ${formatBytes(status.liveTotalBytes)}).\n`)
          return 0
        }
        stdout.write(`Latest checkpoint: ${status.latestSnapshot.id} ("${status.latestSnapshot.label}")\n`)
        if (status.clean) {
          stdout.write(`Status: CLEAN (${status.liveFileCount} files unchanged)\n`)
          return 0
        }
        stdout.write(`Status: DRIFT (${formatDelta(status.delta)}, ${formatBytes(status.delta.bytesDelta)})\n`)
        for (const p of status.delta.added) stdout.write(`  + ${p}\n`)
        for (const p of status.delta.modified) stdout.write(`  ~ ${p}\n`)
        for (const p of status.delta.deleted) stdout.write(`  - ${p}\n`)
        for (const alert of status.alerts) {
          stdout.write(`  [!] ALERT ${alert.code}: ${alert.message}\n`)
        }
        return 0
      }

      case 'diff': {
        const fromId = positionals[1] || 'latest'
        const toId = positionals[2] || 'live'
        const diff = engine.diff({ cwd, fromId, toId, file: flags.file || null })
        if (flags.json) {
          stdout.write(`${JSON.stringify(diff, null, 2)}\n`)
          return 0
        }
        if (diff.summary.filesChanged === 0) {
          stdout.write(`No differences between ${diff.from} and ${diff.to}.\n`)
          return 0
        }
        const useColor = !flags.noColor && Boolean(stdout.isTTY)
        stdout.write(colorizeUnifiedDiff(diff.unified, useColor))
        return 0
      }

      case 'restore':
      case 'rewind': {
        const snapshotId = positionals[1]
        if (!snapshotId) {
          stderr.write('Error: missing <snapId>. Usage: agentrewind restore <snapId> [--only <path>] [--dry-run]\n')
          return 1
        }
        const res = engine.restore({
          cwd,
          snapshotId,
          only: flags.only.length > 0 ? flags.only : null,
          dryRun: Boolean(flags.dryRun),
          deleteExtra: flags.deleteExtra === undefined ? true : Boolean(flags.deleteExtra),
        })
        if (flags.json) {
          stdout.write(`${JSON.stringify(res, null, 2)}\n`)
          return 0
        }
        const prefix = res.dryRun ? '[DRY-RUN] ' : ''
        stdout.write(`${prefix}Restore to ${res.snapshotId} ("${res.snapshotLabel}")\n`)
        if (res.safetyCheckpointId) {
          stdout.write(`  Pre-restore safety checkpoint: ${res.safetyCheckpointId}\n`)
        }
        if (res.only.length > 0) {
          stdout.write(`  Surgical filter (--only): ${res.only.join(', ')}\n`)
        }
        stdout.write(`  Restored: ${res.restoredFiles.length} | Deleted: ${res.deletedFiles.length} | Unchanged: ${res.unchangedCount}\n`)
        for (const f of res.restoredFiles) stdout.write(`    ↺ ${f.path} (${f.action})\n`)
        for (const p of res.deletedFiles) stdout.write(`    ✕ ${p} (deleted)\n`)
        return 0
      }

      case 'gc': {
        const keepLast = Number.isInteger(flags.keep) ? flags.keep : 20
        const res = engine.gc({ cwd, keepLast, dryRun: Boolean(flags.dryRun) })
        if (flags.json) {
          stdout.write(`${JSON.stringify(res, null, 2)}\n`)
          return 0
        }
        const prefix = res.dryRun ? '[DRY-RUN] ' : ''
        stdout.write(`${prefix}GC complete (keepLast=${res.keepLast}): pruned ${res.prunedSnapshots} snapshot(s), removed ${res.removedBlobs} unreferenced blob(s), reclaimed ${formatBytes(res.reclaimedBytes)}.\n`)
        return 0
      }

      case 'serve': {
        startMcpServer({ engine })
        return 0
      }

      case 'ui': {
        const ui = await startTimeTravelUi({
          engine,
          cwd,
          port: Number.isInteger(flags.port) ? flags.port : 4328,
        })
        stdout.write(`AgentRewind Time-Travel UI running on ${ui.baseUrl}\n`)
        stdout.write(`Workspace: ${ui.workspace}\n`)
        stdout.write(`Authenticated URL: ${ui.accessUrl}\n`)
        stdout.write('Press Ctrl+C to stop.\n')
        if (!flags.noOpen) {
          tryOpenBrowser(ui.accessUrl)
        }
        await new Promise((resolveStop) => {
          const shutdown = async () => {
            await ui.close()
            resolveStop()
          }
          process.once('SIGINT', shutdown)
          process.once('SIGTERM', shutdown)
        })
        return 0
      }

      case 'demo': {
        const report = runDemo({ homeDir: flags.home })
        if (flags.json) {
          stdout.write(`${JSON.stringify(report, null, 2)}\n`)
        } else {
          stdout.write(formatDemoReport(report))
        }
        return 0
      }

      default:
        stderr.write(`Unknown command: ${command}\nRun \`agentrewind --help\` for available commands.\n`)
        return 1
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    if (flags.json) {
      stdout.write(`${JSON.stringify({ ok: false, code: error && error.code ? error.code : 'CLI_ERROR', error: msg }, null, 2)}\n`)
    } else {
      stderr.write(`Error: ${msg}\n`)
    }
    return 1
  }
}
