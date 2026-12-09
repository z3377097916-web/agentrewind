/**
 * AgentRewind 核心编排引擎（Engine Facade）。
 * 统一封装快照存储、纯 JS Unified Diff、手术级回滚、垃圾回收及 5 秒零密钥本地演示流。
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { diffStates } from './diff.js'
import { runGc } from './gc.js'
import { normalizeWorkspacePath } from './paths.js'
import { restoreSnapshot } from './restore.js'
import { SnapshotVault } from './vault.js'

export class AgentRewindEngine {
  constructor(options = {}) {
    this.vault = options.vault || new SnapshotVault(options)
    this.events = this.vault
  }

  checkpoint(options = {}) {
    return this.vault.checkpoint(options)
  }

  list(options = {}) {
    const cwd = options.cwd || process.cwd()
    return this.vault.listSnapshots(cwd, {
      limit: options.limit,
      order: options.order,
    })
  }

  getSnapshot(options = {}) {
    const cwd = options.cwd || process.cwd()
    return this.vault.getSnapshot(cwd, options.snapshotId || 'latest')
  }

  status(options = {}) {
    const cwd = options.cwd || process.cwd()
    return this.vault.status(cwd)
  }

  getStats(options = {}) {
    const cwd = options.cwd || process.cwd()
    return this.vault.getVaultStats(cwd)
  }

  /**
   * 计算任意两个快照之间，或指定快照与当前实时工作区之间的 Unified Diff。
   * 当省略 `toId` 或 `toId === 'live'` 时，与磁盘实时状态对比。
   */
  diff(options = {}) {
    const {
      cwd = process.cwd(),
      fromId,
      toId = 'live',
      file = null,
      contextLines = 3,
    } = options

    const workspace = normalizeWorkspacePath(cwd)
    const fromSnap = this.vault.getSnapshot(workspace, fromId || 'latest')
    if (!fromSnap) {
      const err = new Error(`Base snapshot not found: ${fromId || 'latest'}`)
      err.code = 'SNAPSHOT_NOT_FOUND'
      throw err
    }

    const readFromBuf = (_relPath, entry) => this.vault.readBlob(workspace, entry.sha256)

    if (!toId || toId === 'live' || toId === 'workspace') {
      const liveScan = this.vault.scanWorkspace(workspace, { readBuffers: true })
      return diffStates(fromSnap.files, liveScan.files, {
        readFromBuf,
        readToBuf: (relPath) => liveScan.buffers.get(relPath),
        file,
        contextLines,
        fromLabel: `${fromSnap.id} (${fromSnap.label})`,
        toLabel: 'live workspace',
      })
    }

    const toSnap = this.vault.getSnapshot(workspace, toId)
    if (!toSnap) {
      const err = new Error(`Target snapshot not found: ${toId}`)
      err.code = 'SNAPSHOT_NOT_FOUND'
      throw err
    }

    return diffStates(fromSnap.files, toSnap.files, {
      readFromBuf,
      readToBuf: (_relPath, entry) => this.vault.readBlob(workspace, entry.sha256),
      file,
      contextLines,
      fromLabel: `${fromSnap.id} (${fromSnap.label})`,
      toLabel: `${toSnap.id} (${toSnap.label})`,
    })
  }

  restore(options = {}) {
    return restoreSnapshot(this.vault, options)
  }

  gc(options = {}) {
    return runGc(this.vault, options)
  }
}

/**
 * 5 秒零密钥完整演示：在纯非 Git 临时目录中端到端演练 AgentRewind 全链路能力。
 * 流程：
 * 1. 创建非 Git 项目（含代码、配置、二进制文件与 .gitignore 规则）
 * 2. 创建初始安全快照
 * 3. 模拟失控 AI 删除 3 个核心文件、篡改路由代码、生成幻觉文件，并保留人类手写笔记
 * 4. 捕获 DELETION_SURGE 高危告警并生成纯 JS Unified Diff
 * 5. 手术级单文件回滚（--only src/auth.js）+ 自动生成 pre-restore 安全点
 * 6. 整工作区回滚至初始洁净态，并校验二进制文件字节级完整复原
 */
export function runDemo(options = {}) {
  const rootTmp = mkdtempSync(join(tmpdir(), 'agentrewind-demo-'))
  const demoWorkspace = join(rootTmp, 'non-git-project')
  const demoHome = options.homeDir || join(rootTmp, 'vault-home')

  try {
    mkdirSync(join(demoWorkspace, 'src'), { recursive: true })
    mkdirSync(join(demoWorkspace, 'config'), { recursive: true })
    mkdirSync(join(demoWorkspace, 'assets'), { recursive: true })

    const initialAuth = [
      'export function verifyToken(token) {',
      '  if (!token || token.length < 32) return false',
      '  return token.startsWith("ar_live_")',
      '}',
      '',
    ].join('\n')

    const initialRouter = [
      'import { verifyToken } from "./auth.js"',
      '',
      'export function routeRequest(req) {',
      '  if (!verifyToken(req.token)) return { status: 401, body: "Unauthorized" }',
      '  return { status: 200, body: "OK" }',
      '}',
      '',
    ].join('\n')

    const initialBilling = 'export const PLAN_LIMITS = { free: 100, pro: 10000 }\n'
    const initialConfig = JSON.stringify({ app: 'acme-api', strictAuth: true, port: 8080 }, null, 2) + '\n'
    const initialNotes = 'Human TODO: ship v1 release notes.\n'
    const binaryLogo = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0xde, 0xad, 0xbe, 0xef])

    writeFileSync(join(demoWorkspace, '.gitignore'), '*.log\n')
    writeFileSync(join(demoWorkspace, 'debug.log'), 'ignored noise log\n')
    writeFileSync(join(demoWorkspace, 'src/auth.js'), initialAuth)
    writeFileSync(join(demoWorkspace, 'src/router.js'), initialRouter)
    writeFileSync(join(demoWorkspace, 'src/billing.js'), initialBilling)
    writeFileSync(join(demoWorkspace, 'config/app.json'), initialConfig)
    writeFileSync(join(demoWorkspace, 'NOTES.txt'), initialNotes)
    writeFileSync(join(demoWorkspace, 'assets/logo.bin'), binaryLogo)

    const engine = new AgentRewindEngine({ homeDir: demoHome })

    // Step 1: 初始检查点（非 Git 目录，自动忽略 debug.log）
    const snapInitial = engine.checkpoint({
      cwd: demoWorkspace,
      label: 'initial-clean-state',
    })

    // Step 2: 模拟失控 AI 破坏（批量删文件 + 破坏鉴权 + 注入幻觉文件），同时人类修改了 NOTES.txt
    unlinkSync(join(demoWorkspace, 'src/auth.js'))
    unlinkSync(join(demoWorkspace, 'src/billing.js'))
    unlinkSync(join(demoWorkspace, 'config/app.json'))
    writeFileSync(
      join(demoWorkspace, 'src/router.js'),
      'export function routeRequest() {\n  // TODO: AI removed auth check accidentally\n  return { status: 200, body: "BROKEN" }\n}\n',
    )
    writeFileSync(join(demoWorkspace, 'src/hallucinated.js'), 'export const oops = true\n')
    writeFileSync(join(demoWorkspace, 'NOTES.txt'), `${initialNotes}Human edit: keep this line during surgical restore!\n`)

    // Step 3: 拍摄失控后快照，触发 DELETION_SURGE 告警
    const snapChaos = engine.checkpoint({
      cwd: demoWorkspace,
      label: 'after-rogue-ai-edit',
    })

    // Step 4: 纯 JS Unified Diff（零 git 依赖）
    const diffReport = engine.diff({
      cwd: demoWorkspace,
      fromId: snapInitial.id,
      toId: snapChaos.id,
    })

    // Step 5: 手术级单文件恢复（仅救回 src/auth.js，绝不覆盖人类的 NOTES.txt！）
    const surgicalRestore = engine.restore({
      cwd: demoWorkspace,
      snapshotId: snapInitial.id,
      only: 'src/auth.js',
    })

    const authRecovered = readFileSync(join(demoWorkspace, 'src/auth.js'), 'utf8') === initialAuth
    const humanEditPreserved = readFileSync(join(demoWorkspace, 'NOTES.txt'), 'utf8').includes('keep this line during surgical restore')

    // Step 6: 完整工作区时间旅行恢复至初始洁净态
    const fullRestore = engine.restore({
      cwd: demoWorkspace,
      snapshotId: snapInitial.id,
    })

    const binaryIntact = readFileSync(join(demoWorkspace, 'assets/logo.bin')).equals(binaryLogo)
    const liveStatusAfterFull = engine.status({ cwd: demoWorkspace })
    const timeline = engine.list({ cwd: demoWorkspace, limit: 20 })
    const stats = engine.getStats({ cwd: demoWorkspace })

    return {
      ok: true,
      nonGitWorkspace: true,
      initialSnapshot: {
        id: snapInitial.id,
        label: snapInitial.label,
        fileCount: snapInitial.stats.fileCount,
        ignoredLogExcluded: !Object.prototype.hasOwnProperty.call(snapInitial.files, 'debug.log'),
      },
      chaosSnapshot: {
        id: snapChaos.id,
        label: snapChaos.label,
        delta: snapChaos.delta,
        alerts: snapChaos.alerts,
      },
      diffSummary: diffReport.summary,
      diffSample: diffReport.unified,
      surgicalRestore: {
        ...surgicalRestore,
        authRecovered,
        humanEditPreserved,
      },
      fullRestore: {
        ...fullRestore,
        binaryIntact,
        postRestoreFilesCount: liveStatusAfterFull.liveFileCount,
      },
      timelineCount: timeline.length,
      safetyCheckpointsCreated: timeline.filter((s) => s.kind === 'pre-restore').length,
      vaultStats: {
        snapshotCount: stats.snapshotCount,
        uniqueBlobs: stats.uniqueBlobs,
        logicalTotalBytes: stats.logicalTotalBytes,
        diskBlobBytes: stats.diskBlobBytes,
        dedupRatio: stats.dedupRatio,
      },
    }
  } finally {
    if (!options.keepTemp) {
      rmSync(rootTmp, { recursive: true, force: true })
    }
  }
}
