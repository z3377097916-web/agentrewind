/**
 * SHA-256 内容寻址去重快照存储仓库（零 Git 依赖）。
 *
 * 仓库目录结构：
 *   <home>/vaults/<workspaceHash>/
 *     ├── index.json                  # 工作区快照时间线索引（原子写入）
 *     ├── snapshots/<snapId>.json     # 单个快照完整文件清单与变更摘要（原子写入）
 *     └── blobs/<sha[0..1]>/<sha>.gz  # gzip 压缩的内容寻址文件块（相同内容跨 100 个快照仅存 1 份）
 */

import { createHash, randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { createIgnoreMatcher } from './ignore.js'
import {
  getAgentRewindHome,
  getVaultDir,
  getWorkspaceHash,
  normalizeWorkspacePath,
  validateSnapshotId,
} from './paths.js'

export const DEFAULT_DELETION_SURGE = Object.freeze({
  minDeletedFiles: 3,
  minDeletedRatio: 0.3,
  absoluteDeletedThreshold: 10,
})

/**
 * 判断字节缓冲区是否属于二进制文件（检查前 8KB 内是否含 NUL 字节或高比例不可打印控制字符）。
 */
export function isBinaryBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return false
  const len = Math.min(buf.length, 8192)
  let suspicious = 0
  for (let i = 0; i < len; i += 1) {
    const byte = buf[i]
    if (byte === 0x00) return true
    if (byte < 0x07 || (byte > 0x0d && byte < 0x20) || byte === 0x7f) {
      suspicious += 1
    }
  }
  return suspicious / len > 0.2
}

/**
 * 计算 Buffer 的 SHA-256 十六进制摘要。
 */
export function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

/**
 * 原子写入任意二进制内容（同目录 .tmp + renameSync），防止崩溃产生半写文件。
 */
export function writeFileAtomic(targetPath, data, mode) {
  mkdirSync(dirname(targetPath), { recursive: true })
  const tmpPath = `${targetPath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  try {
    writeFileSync(tmpPath, data, mode !== undefined ? { mode } : undefined)
    renameSync(tmpPath, targetPath)
  } catch (error) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath)
    } catch {
      // 清理临时文件失败忽略
    }
    throw error
  }
}

/**
 * 原子写入格式化 JSON 文件。
 */
export function writeJsonAtomic(targetPath, payload) {
  writeFileAtomic(targetPath, `${JSON.stringify(payload, null, 2)}\n`)
}

/**
 * 计算两份文件清单之间的精确增量摘要与 DELETION_SURGE 异常删除告警。
 */
export function computeDeltaAndAlerts(prevFiles, currFiles, thresholds = {}) {
  const cfg = { ...DEFAULT_DELETION_SURGE, ...(thresholds || {}) }
  const prev = prevFiles || {}
  const curr = currFiles || {}

  const added = []
  const modified = []
  const deleted = []
  let prevTotalBytes = 0
  let currTotalBytes = 0

  for (const [filePath, entry] of Object.entries(prev)) {
    prevTotalBytes += entry.size || 0
    if (!Object.prototype.hasOwnProperty.call(curr, filePath)) {
      deleted.push(filePath)
    }
  }

  for (const [filePath, entry] of Object.entries(curr)) {
    currTotalBytes += entry.size || 0
    if (!Object.prototype.hasOwnProperty.call(prev, filePath)) {
      added.push(filePath)
    } else if (prev[filePath].sha256 !== entry.sha256) {
      modified.push(filePath)
    }
  }

  added.sort()
  modified.sort()
  deleted.sort()

  const prevCount = Object.keys(prev).length
  const deletedRatio = prevCount > 0 ? deleted.length / prevCount : 0
  const bytesDelta = currTotalBytes - prevTotalBytes
  const alerts = []

  const isSurgeByRatio = deleted.length >= cfg.minDeletedFiles && deletedRatio >= cfg.minDeletedRatio
  const isSurgeByCount = deleted.length >= cfg.absoluteDeletedThreshold
  const isTotalWipe = prevCount >= 2 && deleted.length === prevCount

  if (prevFiles && (isSurgeByRatio || isSurgeByCount || isTotalWipe)) {
    const pct = Math.round(deletedRatio * 100)
    alerts.push({
      code: 'DELETION_SURGE',
      severity: 'high',
      message: `Deletion surge detected: ${deleted.length} of ${prevCount} tracked files (${pct}%) were deleted since previous checkpoint.`,
      deletedCount: deleted.length,
      previousFileCount: prevCount,
      deletedRatio: Number(deletedRatio.toFixed(4)),
      deletedFiles: deleted.slice(0, 50),
    })
  }

  return {
    delta: {
      added,
      modified,
      deleted,
      bytesDelta,
      totalChanges: added.length + modified.length + deleted.length,
    },
    alerts,
  }
}

export class SnapshotVault extends EventEmitter {
  constructor(options = {}) {
    super()
    this.homeDir = getAgentRewindHome(options.homeDir)
    this.extraIgnores = Array.isArray(options.extraIgnores) ? options.extraIgnores : []
    this.deletionSurgeThresholds = {
      ...DEFAULT_DELETION_SURGE,
      ...(options.deletionSurgeThresholds || {}),
    }
    this._seq = 0
  }

  getVaultPaths(cwd = process.cwd()) {
    const workspace = normalizeWorkspacePath(cwd)
    const workspaceHash = getWorkspaceHash(workspace)
    const vaultDir = getVaultDir(workspace, this.homeDir)
    return {
      workspace,
      workspaceHash,
      vaultDir,
      blobsDir: join(vaultDir, 'blobs'),
      snapshotsDir: join(vaultDir, 'snapshots'),
      indexPath: join(vaultDir, 'index.json'),
    }
  }

  ensureVaultDirs(cwd = process.cwd()) {
    const paths = this.getVaultPaths(cwd)
    mkdirSync(paths.blobsDir, { recursive: true })
    mkdirSync(paths.snapshotsDir, { recursive: true })
    return paths
  }

  getBlobPath(blobsDir, sha256) {
    return join(blobsDir, sha256.slice(0, 2), `${sha256}.gz`)
  }

  /**
   * 写入内容寻址 gzip 块（若块已存在直接复用，返回 reused=true）。
   */
  storeBlob(blobsDir, sha256, rawBuffer) {
    const blobPath = this.getBlobPath(blobsDir, sha256)
    if (existsSync(blobPath)) {
      const st = statSync(blobPath)
      return { reused: true, compressedBytes: st.size, blobPath }
    }
    const compressed = gzipSync(rawBuffer, { level: 6 })
    writeFileAtomic(blobPath, compressed)
    return { reused: false, compressedBytes: compressed.length, blobPath }
  }

  /**
   * 从仓库读取并解压文件块，同时校验 SHA-256 完整性。
   */
  readBlob(cwd, sha256) {
    if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
      const err = new Error(`Invalid blob SHA-256 hash: ${String(sha256)}`)
      err.code = 'INVALID_BLOB_HASH'
      throw err
    }
    const { blobsDir } = this.getVaultPaths(cwd)
    const blobPath = this.getBlobPath(blobsDir, sha256)
    if (!existsSync(blobPath)) {
      const err = new Error(`Missing content blob for hash ${sha256.slice(0, 12)}`)
      err.code = 'BLOB_NOT_FOUND'
      throw err
    }
    const compressed = readFileSync(blobPath)
    const raw = gunzipSync(compressed)
    const actual = sha256Hex(raw)
    if (actual !== sha256) {
      const err = new Error(`Blob integrity mismatch for ${sha256.slice(0, 12)}: got ${actual.slice(0, 12)}`)
      err.code = 'BLOB_CORRUPT'
      throw err
    }
    return raw
  }

  /**
   * 扫描工作区当前所有未被忽略的常规文件（不跟踪符号链接以防死循环与目录逃逸）。
   */
  scanWorkspace(cwd = process.cwd(), { readBuffers = false } = {}) {
    const workspace = normalizeWorkspacePath(cwd)
    if (!existsSync(workspace)) {
      const err = new Error(`Workspace directory does not exist: ${workspace}`)
      err.code = 'WORKSPACE_NOT_FOUND'
      throw err
    }

    const matcher = createIgnoreMatcher(workspace, this.extraIgnores)
    const files = {}
    const buffers = readBuffers ? new Map() : null
    let totalBytes = 0

    const walk = (dirAbs, relPrefix) => {
      const entries = readdirSync(dirAbs, { withFileTypes: true })
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))

      for (const entry of entries) {
        // 严格跳过符号链接，防止目录逃逸和循环引用
        if (entry.isSymbolicLink()) continue

        const relPosix = relPrefix ? `${relPrefix}/${entry.name}` : entry.name
        const fullPath = join(dirAbs, entry.name)

        if (entry.isDirectory()) {
          if (matcher.isIgnored(relPosix, true)) continue
          matcher.addSubdirIgnoreFile(fullPath, relPosix)
          walk(fullPath, relPosix)
          continue
        }

        if (!entry.isFile()) continue
        if (matcher.isIgnored(relPosix, false)) continue

        const buf = readFileSync(fullPath)
        const st = statSync(fullPath)
        const hash = sha256Hex(buf)
        const binary = isBinaryBuffer(buf)
        files[relPosix] = {
          sha256: hash,
          size: buf.length,
          mode: st.mode & 0o777,
          binary,
        }
        totalBytes += buf.length
        if (buffers) {
          buffers.set(relPosix, buf)
        }
      }
    }

    walk(workspace, '')
    return { workspace, files, buffers, totalBytes }
  }

  /**
   * 读取工作区快照索引（不存在时返回默认空索引）。
   */
  readIndex(cwd = process.cwd()) {
    const paths = this.getVaultPaths(cwd)
    if (!existsSync(paths.indexPath)) {
      return {
        version: 1,
        workspace: paths.workspace,
        workspaceHash: paths.workspaceHash,
        updatedAt: null,
        snapshots: [],
      }
    }
    const parsed = JSON.parse(readFileSync(paths.indexPath, 'utf8'))
    if (!Array.isArray(parsed.snapshots)) parsed.snapshots = []
    return parsed
  }

  writeIndex(cwd, indexData) {
    const paths = this.ensureVaultDirs(cwd)
    const payload = {
      version: 1,
      workspace: paths.workspace,
      workspaceHash: paths.workspaceHash,
      updatedAt: new Date().toISOString(),
      snapshots: indexData.snapshots || [],
    }
    writeJsonAtomic(paths.indexPath, payload)
    return payload
  }

  _generateSnapshotId(now = new Date()) {
    this._seq = (this._seq + 1) % 10000
    const pad = (n, w = 2) => String(n).padStart(w, '0')
    const stamp =
      `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}_` +
      `${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`
    const rand = randomBytes(3).toString('hex')
    return `snap_${stamp}_${rand}`
  }

  /**
   * 创建新的内容寻址增量快照。
   */
  checkpoint({ cwd = process.cwd(), label = '', kind = 'manual', deletionSurgeThresholds } = {}) {
    const paths = this.ensureVaultDirs(cwd)
    const index = this.readIndex(paths.workspace)
    const prevSummary = index.snapshots.length > 0 ? index.snapshots[index.snapshots.length - 1] : null
    const prevManifest = prevSummary ? this.getSnapshot(paths.workspace, prevSummary.id) : null

    const scan = this.scanWorkspace(paths.workspace, { readBuffers: true })
    let newBlobs = 0
    let reusedBlobs = 0
    let storedBlobBytes = 0

    for (const [relPosix, meta] of Object.entries(scan.files)) {
      const buf = scan.buffers.get(relPosix)
      const res = this.storeBlob(paths.blobsDir, meta.sha256, buf)
      if (res.reused) reusedBlobs += 1
      else newBlobs += 1
      storedBlobBytes += res.compressedBytes
    }

    const { delta, alerts } = computeDeltaAndAlerts(
      prevManifest ? prevManifest.files : null,
      scan.files,
      deletionSurgeThresholds || this.deletionSurgeThresholds,
    )

    const now = new Date()
    const id = this._generateSnapshotId(now)
    const cleanLabel = typeof label === 'string' && label.trim() ? label.trim() : `checkpoint-${index.snapshots.length + 1}`

    const manifest = {
      id,
      version: 1,
      workspace: paths.workspace,
      workspaceHash: paths.workspaceHash,
      label: cleanLabel,
      kind: kind || 'manual',
      parentId: prevManifest ? prevManifest.id : null,
      createdAt: now.toISOString(),
      stats: {
        fileCount: Object.keys(scan.files).length,
        totalBytes: scan.totalBytes,
        storedBlobBytes,
        newBlobs,
        reusedBlobs,
      },
      delta,
      alerts,
      files: scan.files,
    }

    const manifestPath = join(paths.snapshotsDir, `${id}.json`)
    writeJsonAtomic(manifestPath, manifest)

    const summary = {
      id: manifest.id,
      label: manifest.label,
      kind: manifest.kind,
      parentId: manifest.parentId,
      createdAt: manifest.createdAt,
      stats: manifest.stats,
      deltaSummary: {
        added: delta.added.length,
        modified: delta.modified.length,
        deleted: delta.deleted.length,
        bytesDelta: delta.bytesDelta,
        totalChanges: delta.totalChanges,
      },
      alerts,
    }

    index.snapshots.push(summary)
    this.writeIndex(paths.workspace, index)

    const eventPayload = {
      type: 'checkpoint',
      timestamp: manifest.createdAt,
      workspace: paths.workspace,
      snapshot: summary,
    }
    this.emit('event', eventPayload)

    return manifest
  }

  /**
   * 列出工作区快照时间线（默认从最新到最旧返回）。
   */
  listSnapshots(cwd = process.cwd(), { limit = 50, order = 'desc' } = {}) {
    const index = this.readIndex(cwd)
    const items = [...index.snapshots]
    if (order !== 'asc') {
      items.reverse()
    }
    const max = Number.isInteger(limit) && limit > 0 ? limit : 50
    return items.slice(0, max)
  }

  /**
   * 按完整 ID、唯一前缀或 'latest' 解析并读取完整快照清单。
   */
  getSnapshot(cwd = process.cwd(), snapshotId = 'latest') {
    const paths = this.getVaultPaths(cwd)
    const index = this.readIndex(paths.workspace)

    let targetId = snapshotId
    if (!targetId || targetId === 'latest') {
      if (index.snapshots.length === 0) return null
      targetId = index.snapshots[index.snapshots.length - 1].id
    } else {
      targetId = validateSnapshotId(targetId)
      const exact = index.snapshots.find((s) => s.id === targetId)
      if (!exact) {
        const matches = index.snapshots.filter((s) => s.id.startsWith(targetId))
        if (matches.length === 1) {
          targetId = matches[0].id
        } else if (matches.length > 1) {
          const err = new Error(`Ambiguous snapshot prefix "${snapshotId}" matches ${matches.length} snapshots`)
          err.code = 'AMBIGUOUS_SNAPSHOT_ID'
          throw err
        }
      }
    }

    const manifestPath = join(paths.snapshotsDir, `${targetId}.json`)
    if (!existsSync(manifestPath)) return null
    return JSON.parse(readFileSync(manifestPath, 'utf8'))
  }

  /**
   * 对比当前实时磁盘工作区与最近一次快照的差异及实时删除激增告警。
   */
  status(cwd = process.cwd()) {
    const workspace = normalizeWorkspacePath(cwd)
    const latest = this.getSnapshot(workspace, 'latest')
    const scan = this.scanWorkspace(workspace, { readBuffers: false })
    const { delta, alerts } = computeDeltaAndAlerts(
      latest ? latest.files : null,
      scan.files,
      this.deletionSurgeThresholds,
    )

    return {
      workspace,
      hasCheckpoint: Boolean(latest),
      latestSnapshot: latest
        ? {
            id: latest.id,
            label: latest.label,
            kind: latest.kind,
            createdAt: latest.createdAt,
            fileCount: latest.stats.fileCount,
          }
        : null,
      liveFileCount: Object.keys(scan.files).length,
      liveTotalBytes: scan.totalBytes,
      clean: Boolean(latest) && delta.totalChanges === 0,
      delta,
      alerts,
    }
  }

  /**
   * 统计仓库磁盘占用与 SHA-256 内容寻址去重率。
   */
  getVaultStats(cwd = process.cwd()) {
    const paths = this.getVaultPaths(cwd)
    const index = this.readIndex(paths.workspace)

    let logicalTotalBytes = 0
    let logicalFileRefs = 0
    for (const snap of index.snapshots) {
      logicalTotalBytes += (snap.stats && snap.stats.totalBytes) || 0
      logicalFileRefs += (snap.stats && snap.stats.fileCount) || 0
    }

    let uniqueBlobs = 0
    let diskBlobBytes = 0
    if (existsSync(paths.blobsDir)) {
      for (const prefixDir of readdirSync(paths.blobsDir)) {
        const subDir = join(paths.blobsDir, prefixDir)
        let st
        try {
          st = statSync(subDir)
        } catch {
          continue
        }
        if (!st.isDirectory()) continue
        for (const file of readdirSync(subDir)) {
          if (!file.endsWith('.gz')) continue
          try {
            const fst = statSync(join(subDir, file))
            uniqueBlobs += 1
            diskBlobBytes += fst.size
          } catch {
            // 忽略并发删除
          }
        }
      }
    }

    const savedBytes = Math.max(0, logicalTotalBytes - diskBlobBytes)
    const dedupRatio = logicalTotalBytes > 0 ? Number((savedBytes / logicalTotalBytes).toFixed(4)) : 0

    return {
      workspace: paths.workspace,
      workspaceHash: paths.workspaceHash,
      vaultDir: paths.vaultDir,
      snapshotCount: index.snapshots.length,
      uniqueBlobs,
      logicalFileRefs,
      logicalTotalBytes,
      diskBlobBytes,
      savedBytes,
      dedupRatio,
    }
  }
}
