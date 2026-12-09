/**
 * 快照保留策略与孤立内容块垃圾回收器（GC）。
 * 根据 `keepLast` 裁剪过旧快照，并扫描清除不再被任何保留快照引用的 SHA-256 gzip 块，精确回报回收字节数。
 */

import { existsSync, readdirSync, readFileSync, rmdirSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 执行快照裁剪与孤立内容块回收。
 */
export function runGc(vault, options = {}) {
  const {
    cwd = process.cwd(),
    keepLast = 20,
    dryRun = false,
  } = options

  const parsedKeep = Number(keepLast)
  if (!Number.isInteger(parsedKeep) || parsedKeep < 0) {
    const err = new Error(`Invalid keepLast value: ${keepLast} (must be an integer >= 0)`)
    err.code = 'INVALID_GC_OPTION'
    throw err
  }

  const paths = vault.getVaultPaths(cwd)
  const index = vault.readIndex(paths.workspace)
  const all = index.snapshots || []

  const splitAt = parsedKeep === 0 ? all.length : Math.max(0, all.length - parsedKeep)
  const toPrune = all.slice(0, splitAt)
  const toKeep = all.slice(splitAt)

  // 收集保留快照引用的全部 SHA-256 内容块
  const referencedHashes = new Set()
  for (const summary of toKeep) {
    const manifestPath = join(paths.snapshotsDir, `${summary.id}.json`)
    if (!existsSync(manifestPath)) continue
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
      for (const entry of Object.values(manifest.files || {})) {
        if (entry && typeof entry.sha256 === 'string') {
          referencedHashes.add(entry.sha256)
        }
      }
    } catch {
      // 若某个清单损坏则跳过其哈希收集
    }
  }

  // 计算并清理被淘汰快照清单
  let reclaimedManifestBytes = 0
  const prunedSnapshotIds = []
  for (const summary of toPrune) {
    prunedSnapshotIds.push(summary.id)
    const manifestPath = join(paths.snapshotsDir, `${summary.id}.json`)
    if (existsSync(manifestPath)) {
      try {
        reclaimedManifestBytes += statSync(manifestPath).size
        if (!dryRun) unlinkSync(manifestPath)
      } catch {
        // 忽略并发删除
      }
    }
  }

  // 扫描 blobs 目录找出所有孤立块
  let removedBlobs = 0
  let keptBlobs = 0
  let reclaimedBlobBytes = 0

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

      for (const fileName of readdirSync(subDir)) {
        if (!fileName.endsWith('.gz')) continue
        const hash = fileName.slice(0, -3)
        const fullPath = join(subDir, fileName)
        if (referencedHashes.has(hash)) {
          keptBlobs += 1
          continue
        }
        try {
          const fst = statSync(fullPath)
          reclaimedBlobBytes += fst.size
          removedBlobs += 1
          if (!dryRun) unlinkSync(fullPath)
        } catch {
          // 忽略并发删除
        }
      }

      if (!dryRun) {
        try {
          if (readdirSync(subDir).length === 0) {
            rmdirSync(subDir)
          }
        } catch {
          // 忽略
        }
      }
    }
  }

  if (!dryRun && toPrune.length > 0) {
    vault.writeIndex(paths.workspace, { snapshots: toKeep })
  }

  const result = {
    ok: true,
    dryRun: Boolean(dryRun),
    workspace: paths.workspace,
    keepLast: parsedKeep,
    prunedSnapshots: toPrune.length,
    prunedSnapshotIds,
    keptSnapshots: toKeep.length,
    removedBlobs,
    keptBlobs,
    reclaimedBlobBytes,
    reclaimedManifestBytes,
    reclaimedBytes: reclaimedBlobBytes + reclaimedManifestBytes,
  }

  if (!dryRun) {
    vault.emit('event', {
      type: 'gc',
      timestamp: new Date().toISOString(),
      workspace: paths.workspace,
      result,
    })
  }

  return result
}
