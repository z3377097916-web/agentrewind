/**
 * DeepSeek Harness (DSH) 原生 Cordis 插件适配器。
 *
 * 安装方式：
 *   dsh plugin --profile web add github:z3377097916-web/agentrewind
 *
 * 特性：
 * - 同时兼容 npm/pnpm 常规部署与 Electron Desktop app.asar 打包部署
 * - 在 DSH 中原生注册 6 个 rewind_* 时间旅行工具（零 Git 依赖）
 * - 严格遵守安全规范：不在 DSH 宿主暴露任何无鉴权 HTTP 路由
 * - 通过 ctx.effect 注册完整清理器，支持热重载与干净卸载
 */

import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { AgentRewindEngine } from '../core/engine.js'

export const name = 'agentrewind'
export const inject = ['tools']

let defineToolCache = null

function pickExport(mod, key) {
  const fn = (mod && mod[key]) || (mod && mod.default && mod.default[key])
  return typeof fn === 'function' ? fn : null
}

/**
 * 兼容普通 node_modules 安装与 Electron app.asar 打包运行的 DSH 模块加载器。
 */
export async function loadHarnessModule(specifier) {
  const errors = []
  try {
    return await import(specifier)
  } catch (error) {
    errors.push(`direct import: ${error && error.code ? error.code : String(error && error.message)}`)
  }

  const bases = []
  if (process.argv[1]) bases.push(process.argv[1])
  if (process.argv[2]) bases.push(join(process.argv[2], '_'))
  bases.push(process.execPath)

  for (const base of bases) {
    try {
      const resolved = createRequire(base).resolve(specifier)
      return await import(pathToFileURL(resolved).href)
    } catch (error) {
      errors.push(`${base}: ${error && error.code ? error.code : String(error && error.message)}`)
    }
  }
  throw new Error(`Unable to resolve DSH module "${specifier}": ${errors.join('; ')}`)
}

export async function loadDefineTool(customLoader) {
  if (typeof customLoader === 'function') return customLoader
  if (defineToolCache) return defineToolCache
  const mod = await loadHarnessModule('@deepseek-ai/dsh-tools')
  const fn = pickExport(mod, 'defineTool')
  if (!fn) throw new Error('@deepseek-ai/dsh-tools did not export defineTool')
  defineToolCache = fn
  return fn
}

/**
 * 构造符合 DSH defineTool 契约的 6 个原生 rewind_* 工具定义。
 */
export function buildDshToolSpecs(engine) {
  const jsonOutput = {
    schema: {
      type: 'object',
      additionalProperties: true,
      properties: {
        ok: { type: 'boolean', required: true, description: 'Whether the rewind action succeeded.' },
        summary: { type: 'string', required: true, description: 'Concise human-readable summary.' },
        dataJson: { type: 'string', required: true, description: 'Structured JSON payload.' },
      },
    },
    render: (_args, value) => [{
      type: 'text',
      text: `${value.summary}\n\n${value.dataJson}`,
    }],
  }

  const wrap = (fn) => async (args, exec) => {
    const safeArgs = args && typeof args === 'object' ? args : {}
    const cwd = (typeof safeArgs.cwd === 'string' && safeArgs.cwd.trim())
      ? safeArgs.cwd.trim()
      : ((exec && exec.cwd) || process.cwd())
    try {
      const { summary, data, ok = true } = await fn(safeArgs, { cwd, exec })
      return {
        ok: Boolean(ok),
        summary,
        dataJson: JSON.stringify(data, null, 2),
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      return {
        ok: false,
        summary: `AgentRewind error: ${msg}`,
        dataJson: JSON.stringify({
          ok: false,
          code: error && error.code ? error.code : 'REWIND_ERROR',
          error: msg,
        }, null, 2),
      }
    }
  }

  return [
    {
      name: 'rewind_checkpoint',
      description: 'Take an instant SHA-256 deduplicated workspace checkpoint before risky edits (works without Git, raises DELETION_SURGE alerts on mass deletion).',
      parameters: {
        label: { type: 'string', description: 'Optional descriptive label for the snapshot.' },
        cwd: { type: 'string', description: 'Optional workspace path override.' },
      },
      output: jsonOutput,
      execute: wrap(async (args, { cwd }) => {
        const snap = engine.checkpoint({ cwd, label: args.label || '' })
        const alertHint = snap.alerts.length > 0 ? ` | ALERT: ${snap.alerts.map((a) => a.code).join(', ')}` : ''
        return {
          ok: true,
          summary: `Checkpoint ${snap.id} ("${snap.label}") saved: ${snap.stats.fileCount} files (${snap.stats.reusedBlobs} blobs reused)${alertHint}.`,
          data: {
            id: snap.id,
            label: snap.label,
            kind: snap.kind,
            createdAt: snap.createdAt,
            stats: snap.stats,
            delta: snap.delta,
            alerts: snap.alerts,
          },
        }
      }),
    },
    {
      name: 'rewind_list',
      description: 'List workspace checkpoints with change deltas (+added/~mod/-del), pre-restore safety checkpoints, and deletion surge alerts.',
      parameters: {
        limit: { type: 'number', description: 'Maximum snapshots to return (default 25).' },
        cwd: { type: 'string', description: 'Optional workspace path override.' },
      },
      output: jsonOutput,
      execute: wrap(async (args, { cwd }) => {
        const limit = Number.isInteger(args.limit) ? args.limit : 25
        const snapshots = engine.list({ cwd, limit })
        const stats = engine.getStats({ cwd })
        return {
          ok: true,
          summary: `Found ${snapshots.length} checkpoint(s) (${stats.uniqueBlobs} unique blobs, ${Math.round(stats.dedupRatio * 100)}% dedup savings).`,
          data: { workspace: stats.workspace, stats, snapshots },
        }
      }),
    },
    {
      name: 'rewind_diff',
      description: 'Generate a pure-JS Unified Diff between any two snapshots or between a snapshot and the live workspace.',
      parameters: {
        from_id: { type: 'string', required: true, description: 'Base snapshot ID, prefix, or "latest".' },
        to_id: { type: 'string', description: 'Target snapshot ID, or omit/"live" to diff against disk.' },
        file: { type: 'string', description: 'Optional relative file path or prefix filter.' },
        cwd: { type: 'string', description: 'Optional workspace path override.' },
      },
      output: jsonOutput,
      execute: wrap(async (args, { cwd }) => {
        const diff = engine.diff({
          cwd,
          fromId: args.from_id,
          toId: args.to_id || 'live',
          file: args.file || null,
        })
        return {
          ok: true,
          summary: `Diff ${diff.from} -> ${diff.to}: ${diff.summary.filesChanged} file(s) (+${diff.summary.insertions}/-${diff.summary.deletions}).`,
          data: diff,
        }
      }),
    },
    {
      name: 'rewind_restore',
      description: 'Restore full workspace or surgically restore specific paths (`only`) from a checkpoint, automatically creating a reversible `pre-restore` safety checkpoint first.',
      parameters: {
        snapshot_id: { type: 'string', required: true, description: 'Target snapshot ID, prefix, or "latest".' },
        only: { type: 'string', description: 'Optional comma-separated relative paths or prefixes for surgical restore.' },
        dry_run: { type: 'boolean', description: 'Preview restore plan without modifying files.' },
        delete_extra: { type: 'boolean', description: 'Delete files added since the target snapshot (default true).' },
        cwd: { type: 'string', description: 'Optional workspace path override.' },
      },
      output: jsonOutput,
      execute: wrap(async (args, { cwd }) => {
        const onlyList = typeof args.only === 'string' && args.only.trim()
          ? args.only.split(',').map((s) => s.trim()).filter(Boolean)
          : (Array.isArray(args.only) ? args.only : null)
        const res = engine.restore({
          cwd,
          snapshotId: args.snapshot_id,
          only: onlyList,
          dryRun: Boolean(args.dry_run),
          deleteExtra: args.delete_extra === undefined ? true : Boolean(args.delete_extra),
        })
        const safetyHint = res.safetyCheckpointId ? ` | safety=${res.safetyCheckpointId}` : ''
        return {
          ok: res.ok,
          summary: `${res.dryRun ? '[dry-run] ' : ''}Restore to ${res.snapshotId}: ${res.restoredFiles.length} restored, ${res.deletedFiles.length} deleted${safetyHint}.`,
          data: res,
        }
      }),
    },
    {
      name: 'rewind_status',
      description: 'Show live added, modified, and deleted files since the latest checkpoint along with DELETION_SURGE warnings.',
      parameters: {
        cwd: { type: 'string', description: 'Optional workspace path override.' },
      },
      output: jsonOutput,
      execute: wrap(async (_args, { cwd }) => {
        const status = engine.status({ cwd })
        const stats = engine.getStats({ cwd })
        const alertHint = status.alerts.length > 0 ? ` | ALERT: ${status.alerts[0].code}` : ''
        return {
          ok: true,
          summary: status.hasCheckpoint
            ? (status.clean
                ? `Workspace is clean relative to ${status.latestSnapshot.id}.`
                : `Drift since ${status.latestSnapshot.id}: +${status.delta.added.length} ~${status.delta.modified.length} -${status.delta.deleted.length}${alertHint}.`)
            : `No checkpoints yet for ${status.workspace} (${status.liveFileCount} tracked files).`,
          data: { status, stats },
        }
      }),
    },
    {
      name: 'rewind_gc',
      description: 'Prune older checkpoints keeping the newest `keep_last` and sweep unreferenced gzip blobs to reclaim disk space.',
      parameters: {
        keep_last: { type: 'number', description: 'Number of most recent snapshots to keep (default 20).' },
        dry_run: { type: 'boolean', description: 'Preview reclaimable snapshots and bytes without deleting.' },
        cwd: { type: 'string', description: 'Optional workspace path override.' },
      },
      output: jsonOutput,
      execute: wrap(async (args, { cwd }) => {
        const keepLast = args.keep_last === undefined ? 20 : args.keep_last
        const res = engine.gc({ cwd, keepLast, dryRun: Boolean(args.dry_run) })
        return {
          ok: res.ok,
          summary: `${res.dryRun ? '[dry-run] ' : ''}GC pruned ${res.prunedSnapshots} snapshot(s), removed ${res.removedBlobs} blob(s), reclaimed ${res.reclaimedBytes} bytes.`,
          data: res,
        }
      }),
    },
  ]
}

/**
 * Cordis 插件生命周期入口。
 */
export async function apply(ctx, pluginConfig = {}) {
  const logger = ctx && ctx.logger ? ctx.logger : { info: () => {}, warn: () => {} }
  const engine = pluginConfig.engine || new AgentRewindEngine({
    homeDir: pluginConfig.homeDir,
    extraIgnores: pluginConfig.extraIgnores,
    deletionSurgeThresholds: pluginConfig.deletionSurgeThresholds,
  })

  let defineTool
  try {
    defineTool = await loadDefineTool(pluginConfig._defineTool)
  } catch (error) {
    logger.warn(`agentrewind: failed to load defineTool from @deepseek-ai/dsh-tools: ${error instanceof Error ? error.message : String(error)}`)
    return { registered: 0, engine }
  }

  const specs = buildDshToolSpecs(engine)
  const disposers = []

  for (const spec of specs) {
    const toolDef = defineTool(spec)
    const dispose = ctx.tools.register(toolDef)
    if (typeof dispose === 'function') {
      disposers.push(dispose)
    }
  }

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      for (const dispose of disposers) {
        try {
          dispose()
        } catch {
          // 忽略卸载阶段次生异常
        }
      }
    })
  }

  logger.info(`agentrewind: registered ${specs.length} workspace time-travel tools in DeepSeek Harness`)
  return { registered: specs.length, engine, disposers }
}
