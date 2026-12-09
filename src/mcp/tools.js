/**
 * AgentRewind 标准 MCP 工具定义与统一分发器。
 * 暴露 6 个语义清晰的标准 MCP 工具：
 * - rewind_checkpoint
 * - rewind_list
 * - rewind_diff
 * - rewind_restore
 * - rewind_status
 * - rewind_gc
 */

export const MCP_TOOLS = [
  {
    name: 'rewind_checkpoint',
    description:
      'Take an instant SHA-256 deduplicated workspace snapshot before risky AI edits. Works in both non-Git folders and Git repositories without touching .git history. Automatically detects sudden mass deletions (DELETION_SURGE).',
    inputSchema: {
      type: 'object',
      properties: {
        label: {
          type: 'string',
          description: 'Optional human-readable label for this checkpoint (e.g. "before-auth-refactor").',
        },
        cwd: {
          type: 'string',
          description: 'Target workspace directory (defaults to current working directory).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rewind_list',
    description:
      'List workspace snapshot timeline (newest first) with file counts, delta summaries (+added / ~modified / -deleted), pre-restore tags, and any DELETION_SURGE alerts.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 500,
          description: 'Maximum number of snapshots to return (default 25).',
        },
        cwd: {
          type: 'string',
          description: 'Target workspace directory (defaults to current working directory).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rewind_diff',
    description:
      'Generate a pure-JS Unified Diff between any two snapshots OR between a snapshot and the live workspace on disk (zero git dependency). Supports single-file or directory-prefix filtering.',
    inputSchema: {
      type: 'object',
      required: ['from_id'],
      properties: {
        from_id: {
          type: 'string',
          description: 'Base snapshot ID, unique prefix, or "latest".',
        },
        to_id: {
          type: 'string',
          description: 'Target snapshot ID, or omit / pass "live" to diff against live workspace on disk.',
        },
        file: {
          type: 'string',
          description: 'Optional relative file path, directory prefix, or glob filter.',
        },
        cwd: {
          type: 'string',
          description: 'Target workspace directory (defaults to current working directory).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rewind_restore',
    description:
      'Time-travel restore the workspace (or only specific files/prefixes via `only`) back to a previous snapshot. Automatically creates a `pre-restore` safety checkpoint before modifying a single byte so even restores are 100% reversible.',
    inputSchema: {
      type: 'object',
      required: ['snapshot_id'],
      properties: {
        snapshot_id: {
          type: 'string',
          description: 'Target snapshot ID, unique prefix, or "latest" to restore.',
        },
        only: {
          oneOf: [
            { type: 'string' },
            { type: 'array', items: { type: 'string' } },
          ],
          description: 'Optional relative file path, directory prefix, or array of paths for surgical restore.',
        },
        dry_run: {
          type: 'boolean',
          description: 'Preview files that would be restored or deleted without writing to disk.',
          default: false,
        },
        delete_extra: {
          type: 'boolean',
          description: 'Delete files added after the target snapshot (within `only` scope if specified). Default true.',
          default: true,
        },
        cwd: {
          type: 'string',
          description: 'Target workspace directory (defaults to current working directory).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rewind_status',
    description:
      'Inspect live modified, added, and deleted files on disk since the latest checkpoint, along with real-time DELETION_SURGE alerts and vault deduplication stats.',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: {
          type: 'string',
          description: 'Target workspace directory (defaults to current working directory).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rewind_gc',
    description:
      'Prune old snapshots keeping the newest `keep_last` checkpoints and sweep unreferenced gzip blobs, reporting exact reclaimed bytes.',
    inputSchema: {
      type: 'object',
      properties: {
        keep_last: {
          type: 'integer',
          minimum: 0,
          description: 'Number of most recent snapshots to keep (default 20).',
        },
        dry_run: {
          type: 'boolean',
          description: 'Preview pruned snapshots and reclaimable bytes without deleting anything.',
          default: false,
        },
        cwd: {
          type: 'string',
          description: 'Target workspace directory (defaults to current working directory).',
        },
      },
      additionalProperties: false,
    },
  },
]

function formatToolResponse(summary, payload, isError = false) {
  return {
    content: [
      {
        type: 'text',
        text: `${summary}\n\n${JSON.stringify(payload, null, 2)}`,
      },
    ],
    isError: Boolean(isError),
  }
}

export async function executeMcpTool(engine, toolName, args = {}) {
  const safeArgs = args && typeof args === 'object' ? args : {}
  const cwd = typeof safeArgs.cwd === 'string' && safeArgs.cwd.trim() ? safeArgs.cwd : process.cwd()

  try {
    switch (toolName) {
      case 'rewind_checkpoint': {
        const snap = engine.checkpoint({
          cwd,
          label: safeArgs.label || '',
        })
        const alertNotice = snap.alerts.length > 0 ? ` | WARNING: ${snap.alerts.map((a) => a.code).join(', ')}` : ''
        const summary = `Checkpoint ${snap.id} ("${snap.label}") saved: ${snap.stats.fileCount} files (${snap.stats.newBlobs} new / ${snap.stats.reusedBlobs} deduplicated blobs)${alertNotice}.`
        return formatToolResponse(summary, {
          ok: true,
          id: snap.id,
          label: snap.label,
          kind: snap.kind,
          createdAt: snap.createdAt,
          stats: snap.stats,
          delta: snap.delta,
          alerts: snap.alerts,
        })
      }

      case 'rewind_list': {
        const limit = Number.isInteger(safeArgs.limit) ? safeArgs.limit : 25
        const snapshots = engine.list({ cwd, limit })
        const stats = engine.getStats({ cwd })
        const summary = `Found ${snapshots.length} snapshot(s) in vault (${stats.uniqueBlobs} unique blobs, ${Math.round(stats.dedupRatio * 100)}% dedup savings).`
        return formatToolResponse(summary, {
          ok: true,
          workspace: stats.workspace,
          stats,
          snapshots,
        })
      }

      case 'rewind_diff': {
        if (!safeArgs.from_id) {
          return formatToolResponse('Missing required argument: from_id', { ok: false, error: 'Missing from_id' }, true)
        }
        const diff = engine.diff({
          cwd,
          fromId: safeArgs.from_id,
          toId: safeArgs.to_id || 'live',
          file: safeArgs.file || null,
        })
        const summary = `Diff ${diff.from} -> ${diff.to}: ${diff.summary.filesChanged} file(s) changed (+${diff.summary.insertions}/-${diff.summary.deletions}).`
        return formatToolResponse(summary, {
          ok: true,
          ...diff,
        })
      }

      case 'rewind_restore': {
        if (!safeArgs.snapshot_id) {
          return formatToolResponse('Missing required argument: snapshot_id', { ok: false, error: 'Missing snapshot_id' }, true)
        }
        const res = engine.restore({
          cwd,
          snapshotId: safeArgs.snapshot_id,
          only: safeArgs.only || null,
          dryRun: Boolean(safeArgs.dry_run),
          deleteExtra: safeArgs.delete_extra === undefined ? true : Boolean(safeArgs.delete_extra),
        })
        const modeLabel = res.dryRun ? 'Dry-run restore plan' : 'Restored workspace'
        const safetyHint = res.safetyCheckpointId ? ` (pre-restore safety checkpoint: ${res.safetyCheckpointId})` : ''
        const summary = `${modeLabel} to ${res.snapshotId}: ${res.restoredFiles.length} restored, ${res.deletedFiles.length} deleted, ${res.unchangedCount} unchanged${safetyHint}.`
        return formatToolResponse(summary, res)
      }

      case 'rewind_status': {
        const status = engine.status({ cwd })
        const stats = engine.getStats({ cwd })
        const alertHint = status.alerts.length > 0 ? ` | ALERT: ${status.alerts[0].message}` : ''
        const summary = status.hasCheckpoint
          ? (status.clean
              ? `Workspace is clean relative to ${status.latestSnapshot.id} (${status.liveFileCount} tracked files).`
              : `Live drift since ${status.latestSnapshot.id}: +${status.delta.added.length} added, ~${status.delta.modified.length} modified, -${status.delta.deleted.length} deleted${alertHint}.`)
          : `No checkpoints yet for ${status.workspace} (${status.liveFileCount} files ready to snapshot).`
        return formatToolResponse(summary, {
          ok: true,
          status,
          stats,
        })
      }

      case 'rewind_gc': {
        const keepLast = safeArgs.keep_last === undefined ? 20 : safeArgs.keep_last
        const res = engine.gc({
          cwd,
          keepLast,
          dryRun: Boolean(safeArgs.dry_run),
        })
        const summary = `${res.dryRun ? '[dry-run] ' : ''}GC pruned ${res.prunedSnapshots} snapshot(s) and swept ${res.removedBlobs} unreferenced blob(s), reclaiming ${res.reclaimedBytes} bytes.`
        return formatToolResponse(summary, res)
      }

      default:
        return formatToolResponse(`Unknown MCP tool: ${toolName}`, { ok: false, error: `Unknown tool: ${toolName}` }, true)
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    return formatToolResponse(
      `AgentRewind error: ${msg}`,
      {
        ok: false,
        code: error && error.code ? error.code : 'REWIND_ERROR',
        error: msg,
      },
      true,
    )
  }
}
