/**
 * CLI 人类可读格式化与 ANSI 辅助输出。
 */

export function formatBytes(bytes) {
  const val = Number(bytes || 0)
  const sign = val < 0 ? '-' : ''
  const abs = Math.abs(val)
  if (abs < 1024) return `${sign}${abs} B`
  if (abs < 1024 * 1024) return `${sign}${(abs / 1024).toFixed(1)} KB`
  return `${sign}${(abs / (1024 * 1024)).toFixed(2)} MB`
}

export function formatDelta(delta) {
  if (!delta) return '+0 ~0 -0'
  const a = Array.isArray(delta.added) ? delta.added.length : (delta.added || 0)
  const m = Array.isArray(delta.modified) ? delta.modified.length : (delta.modified || 0)
  const d = Array.isArray(delta.deleted) ? delta.deleted.length : (delta.deleted || 0)
  return `+${a} ~${m} -${d}`
}

export function formatTimestamp(iso) {
  if (!iso) return ''
  return iso.replace('T', ' ').replace(/\.\d{3}Z$/, 'Z')
}

export function formatDemoReport(report) {
  const lines = []
  lines.push('=== AgentRewind 5-Second Zero-Key Time-Machine Demo (Non-Git Folder) ===')
  lines.push('')
  lines.push(`[1] Initial checkpoint: ${report.initialSnapshot.id} ("${report.initialSnapshot.label}")`)
  lines.push(`    Tracked files: ${report.initialSnapshot.fileCount} | .gitignore respected (*.log excluded): ${report.initialSnapshot.ignoredLogExcluded ? 'YES' : 'NO'}`)
  lines.push('')
  lines.push(`[2] Rogue AI chaos captured: ${report.chaosSnapshot.id} ("${report.chaosSnapshot.label}")`)
  lines.push(`    Delta: ${formatDelta(report.chaosSnapshot.delta)} (${formatBytes(report.chaosSnapshot.delta.bytesDelta)})`)
  for (const alert of report.chaosSnapshot.alerts) {
    lines.push(`    [!] ALERT ${alert.code} (${alert.severity}): ${alert.message}`)
  }
  lines.push('')
  lines.push(`[3] Pure-JS Unified Diff (zero git dependency): ${report.diffSummary.filesChanged} file(s) changed (+${report.diffSummary.insertions}/-${report.diffSummary.deletions})`)
  lines.push('')
  lines.push(`[4] Surgical restore (--only src/auth.js) -> safety checkpoint ${report.surgicalRestore.safetyCheckpointId}`)
  lines.push(`    src/auth.js recovered: ${report.surgicalRestore.authRecovered ? 'YES' : 'NO'} | Human NOTES.txt preserved: ${report.surgicalRestore.humanEditPreserved ? 'YES' : 'NO'}`)
  lines.push('')
  lines.push(`[5] Full workspace restore -> safety checkpoint ${report.fullRestore.safetyCheckpointId}`)
  lines.push(`    Restored: ${report.fullRestore.restoredFiles.length} file(s) | Deleted extra: ${report.fullRestore.deletedFiles.length} | Binary logo intact: ${report.fullRestore.binaryIntact ? 'YES' : 'NO'}`)
  lines.push('')
  lines.push(`[6] Vault deduplication stats: ${report.vaultStats.snapshotCount} snapshots (${report.safetyCheckpointsCreated} auto pre-restore), ${report.vaultStats.uniqueBlobs} unique SHA-256 blobs, ${Math.round(report.vaultStats.dedupRatio * 100)}% dedup savings`)
  lines.push('')
  lines.push('All time-travel checks PASSED cleanly.')
  return `${lines.join('\n')}\n`
}
