export interface SnapshotFileEntry {
  sha256: string
  size: number
  mode: number
  binary: boolean
}

export interface SnapshotDelta {
  added: string[]
  modified: string[]
  deleted: string[]
  bytesDelta: number
  totalChanges: number
}

export interface DeletionSurgeAlert {
  code: 'DELETION_SURGE'
  severity: 'high'
  message: string
  deletedCount: number
  previousFileCount: number
  deletedRatio: number
  deletedFiles: string[]
}

export interface SnapshotStats {
  fileCount: number
  totalBytes: number
  storedBlobBytes: number
  newBlobs: number
  reusedBlobs: number
}

export interface SnapshotManifest {
  id: string
  version: number
  workspace: string
  workspaceHash: string
  label: string
  kind: 'manual' | 'pre-restore' | 'auto' | string
  parentId: string | null
  createdAt: string
  stats: SnapshotStats
  delta: SnapshotDelta
  alerts: DeletionSurgeAlert[]
  files: Record<string, SnapshotFileEntry>
}

export interface SnapshotSummary {
  id: string
  label: string
  kind: string
  parentId: string | null
  createdAt: string
  stats: SnapshotStats
  deltaSummary: {
    added: number
    modified: number
    deleted: number
    bytesDelta: number
    totalChanges: number
  }
  alerts: DeletionSurgeAlert[]
}

export interface WorkspaceStatus {
  workspace: string
  hasCheckpoint: boolean
  latestSnapshot: {
    id: string
    label: string
    kind: string
    createdAt: string
    fileCount: number
  } | null
  liveFileCount: number
  liveTotalBytes: number
  clean: boolean
  delta: SnapshotDelta
  alerts: DeletionSurgeAlert[]
}

export interface VaultStats {
  workspace: string
  workspaceHash: string
  vaultDir: string
  snapshotCount: number
  uniqueBlobs: number
  logicalFileRefs: number
  logicalTotalBytes: number
  diskBlobBytes: number
  savedBytes: number
  dedupRatio: number
}

export interface FileDiffItem {
  path: string
  status: 'added' | 'modified' | 'deleted'
  binary: boolean
  oldSize?: number
  newSize?: number
  insertions: number
  deletions: number
  unified: string
}

export interface DiffReport {
  from: string
  to: string
  filter: string | null
  summary: {
    filesChanged: number
    added: number
    modified: number
    deleted: number
    insertions: number
    deletions: number
  }
  files: FileDiffItem[]
  unified: string
}

export interface RestoreResult {
  ok: boolean
  dryRun: boolean
  workspace: string
  snapshotId: string
  snapshotLabel: string
  only: string[]
  deleteExtra: boolean
  safetyCheckpointId: string | null
  restoredFiles: Array<{ path: string; action: 'overwrite' | 'recreate'; size: number }>
  deletedFiles: string[]
  unchangedCount: number
  totalChanges: number
}

export interface GcResult {
  ok: boolean
  dryRun: boolean
  workspace: string
  keepLast: number
  prunedSnapshots: number
  prunedSnapshotIds: string[]
  keptSnapshots: number
  removedBlobs: number
  keptBlobs: number
  reclaimedBlobBytes: number
  reclaimedManifestBytes: number
  reclaimedBytes: number
}

export interface EngineOptions {
  homeDir?: string
  extraIgnores?: string[]
  deletionSurgeThresholds?: {
    minDeletedFiles?: number
    minDeletedRatio?: number
    absoluteDeletedThreshold?: number
  }
}

export class AgentRewindEngine {
  constructor(options?: EngineOptions)
  checkpoint(options?: { cwd?: string; label?: string; kind?: string }): SnapshotManifest
  list(options?: { cwd?: string; limit?: number; order?: 'asc' | 'desc' }): SnapshotSummary[]
  getSnapshot(options?: { cwd?: string; snapshotId?: string }): SnapshotManifest | null
  status(options?: { cwd?: string }): WorkspaceStatus
  getStats(options?: { cwd?: string }): VaultStats
  diff(options?: { cwd?: string; fromId?: string; toId?: string; file?: string | null; contextLines?: number }): DiffReport
  restore(options: { cwd?: string; snapshotId: string; only?: string | string[] | null; dryRun?: boolean; deleteExtra?: boolean; skipSafetyCheckpoint?: boolean }): RestoreResult
  gc(options?: { cwd?: string; keepLast?: number; dryRun?: boolean }): GcResult
}

export function runDemo(options?: { homeDir?: string; keepTemp?: boolean }): Record<string, unknown>
export function startMcpServer(options?: { engine?: AgentRewindEngine; input?: NodeJS.ReadableStream; output?: NodeJS.WritableStream; stderr?: boolean }): { transport: unknown; engine: AgentRewindEngine }
export function startTimeTravelUi(options?: { engine?: AgentRewindEngine; cwd?: string; host?: string; port?: number; authToken?: string }): Promise<{
  server: unknown
  workspace: string
  host: string
  port: number
  authToken: string
  baseUrl: string
  accessUrl: string
  close: () => Promise<void>
}>
export function runCli(argv?: string[], io?: { stdout?: NodeJS.WritableStream; stderr?: NodeJS.WritableStream }): Promise<number>
