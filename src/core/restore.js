/**
 * 手术级时间旅行回滚引擎（Surgical Time-Travel Restore）。
 * 核心安全保障：
 * 1. 写入磁盘前严格校验全部路径，彻底杜绝路径穿越与符号链接逃逸。
 * 2. 写入磁盘前预读并校验所有目标 SHA-256 内容块完整性，防止半恢复破坏工作区。
 * 3. 非 dryRun 模式下，触碰磁盘前自动创建 `pre-restore` 安全检查点，保证回滚本身 100% 可逆。
 * 4. 支持全工作区回滚或 `--only` 手术级单文件/目录前缀/glob 精准回滚，保留人类其它编辑。
 */

import { existsSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { compilePathFilter } from './ignore.js'
import {
  normalizeWorkspacePath,
  toPosixRelPath,
  validateSafeRelativePath,
} from './paths.js'
import { writeFileAtomic } from './vault.js'

/**
 * 校验 --only 过滤表达式本身不包含路径穿越片段。
 */
function normalizeAndValidateOnly(only) {
  if (only === undefined || only === null || only === '') return []
  const rawList = Array.isArray(only) ? only : [only]
  const cleaned = []

  for (const item of rawList) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed) continue
    if (trimmed.includes('\0')) {
      const err = new Error(`Unsafe NUL byte in --only filter: ${JSON.stringify(trimmed)}`)
      err.code = 'PATH_TRAVERSAL'
      throw err
    }
    const posix = trimmed.replace(/\\/g, '/')
    if (posix.startsWith('/') || /^[A-Za-z]:/.test(posix)) {
      const err = new Error(`Path traversal rejected in --only filter (absolute path): ${trimmed}`)
      err.code = 'PATH_TRAVERSAL'
      throw err
    }
    const segs = posix.split('/')
    if (segs.includes('..')) {
      const err = new Error(`Path traversal rejected in --only filter (".." segment): ${trimmed}`)
      err.code = 'PATH_TRAVERSAL'
      throw err
    }
    const normalized = toPosixRelPath(posix).replace(/\/+$/, '')
    if (normalized) cleaned.push(normalized)
  }

  return cleaned
}

/**
 * 向上清理因删除文件而变空的子目录（绝不删除工作区根目录本身）。
 */
function pruneEmptyParentDirs(fileAbsPath, workspaceRoot) {
  let current = dirname(fileAbsPath)
  const normRoot = resolve(workspaceRoot)
  while (current !== normRoot) {
    const rel = relative(normRoot, current)
    if (!rel || rel.startsWith('..')) break
    try {
      const entries = readdirSync(current)
      if (entries.length > 0) break
      rmdirSync(current)
    } catch {
      break
    }
    current = dirname(current)
  }
}

/**
 * 执行工作区回滚（或仅 dryRun 预览回滚计划）。
 */
export function restoreSnapshot(vault, options = {}) {
  const {
    cwd = process.cwd(),
    snapshotId,
    only = null,
    dryRun = false,
    deleteExtra = true,
    skipSafetyCheckpoint = false,
  } = options

  const workspace = normalizeWorkspacePath(cwd)
  if (!snapshotId || typeof snapshotId !== 'string') {
    const err = new Error('snapshotId is required for restore')
    err.code = 'MISSING_SNAPSHOT_ID'
    throw err
  }

  const target = vault.getSnapshot(workspace, snapshotId)
  if (!target) {
    const err = new Error(`Snapshot not found: ${snapshotId}`)
    err.code = 'SNAPSHOT_NOT_FOUND'
    throw err
  }

  // 1. 校验 --only 过滤规则并构建匹配函数
  const onlyList = normalizeAndValidateOnly(only)
  const matchesFilter = compilePathFilter(onlyList)

  // 2. 强制校验目标快照清单中的每一条路径，防止恶意篡改的清单写穿工作区
  const targetFiles = target.files || {}
  const validatedTargets = new Map()
  for (const [relPath, entry] of Object.entries(targetFiles)) {
    const checked = validateSafeRelativePath(workspace, relPath)
    validatedTargets.set(checked.posixPath, { entry, checked })
  }

  // 3. 扫描当前实时磁盘文件（仅用于计算精准差异计划）
  const liveScan = vault.scanWorkspace(workspace, { readBuffers: false })
  const liveFiles = liveScan.files

  const toRestore = []
  const toDelete = []
  const unchanged = []

  for (const [posixPath, { entry, checked }] of validatedTargets.entries()) {
    if (!matchesFilter(posixPath)) continue
    const liveEntry = liveFiles[posixPath]
    if (liveEntry && liveEntry.sha256 === entry.sha256) {
      unchanged.push(posixPath)
    } else {
      toRestore.push({
        path: posixPath,
        absPath: checked.absPath,
        entry,
        action: liveEntry ? 'overwrite' : 'recreate',
      })
    }
  }

  if (deleteExtra) {
    for (const livePath of Object.keys(liveFiles)) {
      if (!matchesFilter(livePath)) continue
      if (!validatedTargets.has(livePath)) {
        const checked = validateSafeRelativePath(workspace, livePath)
        toDelete.push({
          path: checked.posixPath,
          absPath: checked.absPath,
        })
      }
    }
  }

  toRestore.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  toDelete.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  unchanged.sort()

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      workspace,
      snapshotId: target.id,
      snapshotLabel: target.label,
      only: onlyList,
      deleteExtra: Boolean(deleteExtra),
      safetyCheckpointId: null,
      restoredFiles: toRestore.map((f) => ({ path: f.path, action: f.action, size: f.entry.size })),
      deletedFiles: toDelete.map((f) => f.path),
      unchangedCount: unchanged.length,
      totalChanges: toRestore.length + toDelete.length,
    }
  }

  // 4. 在触碰磁盘任何字节前，预读并验证所有需要写入的内容块完整性
  const stagedBuffers = new Map()
  for (const item of toRestore) {
    const raw = vault.readBlob(workspace, item.entry.sha256)
    stagedBuffers.set(item.path, raw)
  }

  // 5. 自动创建 pre-restore 安全检查点，使本次回滚本身 100% 可撤销
  let safetyCheckpoint = null
  if (!skipSafetyCheckpoint) {
    safetyCheckpoint = vault.checkpoint({
      cwd: workspace,
      label: `pre-restore before ${target.id}`,
      kind: 'pre-restore',
    })
  }

  // 6. 原子写入需恢复的文件
  for (const item of toRestore) {
    const raw = stagedBuffers.get(item.path)
    const mode = process.platform === 'win32' ? undefined : (item.entry.mode || 0o644)
    writeFileAtomic(item.absPath, raw, mode)
  }

  // 7. 删除多余文件并清理空目录
  for (const item of toDelete) {
    if (existsSync(item.absPath)) {
      unlinkSync(item.absPath)
      pruneEmptyParentDirs(item.absPath, workspace)
    }
  }

  const result = {
    ok: true,
    dryRun: false,
    workspace,
    snapshotId: target.id,
    snapshotLabel: target.label,
    only: onlyList,
    deleteExtra: Boolean(deleteExtra),
    safetyCheckpointId: safetyCheckpoint ? safetyCheckpoint.id : null,
    restoredFiles: toRestore.map((f) => ({ path: f.path, action: f.action, size: f.entry.size })),
    deletedFiles: toDelete.map((f) => f.path),
    unchangedCount: unchanged.length,
    totalChanges: toRestore.length + toDelete.length,
  }

  vault.emit('event', {
    type: 'restore',
    timestamp: new Date().toISOString(),
    workspace,
    result,
  })

  return result
}
