import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentRewindEngine, validateSafeRelativePath } from '../src/index.js'

function makeEnv() {
  const root = mkdtempSync(join(tmpdir(), 'agentrewind-restore-test-'))
  const ws = join(root, 'workspace')
  const home = join(root, 'home')
  mkdirSync(join(ws, 'src'), { recursive: true })
  return { root, ws, home, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

test('Surgical --only restore recovers target file while preserving human edits and creating pre-restore safety checkpoint', () => {
  const { ws, home, cleanup } = makeEnv()
  try {
    writeFileSync(join(ws, 'src/auth.js'), 'export const v = 1\n')
    writeFileSync(join(ws, 'src/human.js'), 'export const mine = "orig"\n')

    const engine = new AgentRewindEngine({ homeDir: home })
    const s1 = engine.checkpoint({ cwd: ws, label: 'baseline' })

    // AI 破坏 auth.js 并增加 extra.js，人类修改 human.js
    writeFileSync(join(ws, 'src/auth.js'), 'BROKEN\n')
    writeFileSync(join(ws, 'src/human.js'), 'export const mine = "human-edit"\n')
    writeFileSync(join(ws, 'src/extra.js'), 'extra file\n')

    // Dry-run 不改磁盘也不产生安全检查点
    const dry = engine.restore({ cwd: ws, snapshotId: s1.id, only: 'src/auth.js', dryRun: true })
    assert.equal(dry.dryRun, true)
    assert.equal(dry.safetyCheckpointId, null)
    assert.equal(dry.restoredFiles.length, 1)
    assert.equal(readFileSync(join(ws, 'src/auth.js'), 'utf8'), 'BROKEN\n')

    // 手术级恢复 src/auth.js
    const res = engine.restore({ cwd: ws, snapshotId: s1.id, only: 'src/auth.js' })
    assert.equal(res.ok, true)
    assert.ok(res.safetyCheckpointId, 'Must automatically create a pre-restore safety checkpoint')
    assert.equal(readFileSync(join(ws, 'src/auth.js'), 'utf8'), 'export const v = 1\n')
    assert.equal(readFileSync(join(ws, 'src/human.js'), 'utf8'), 'export const mine = "human-edit"\n')
    assert.equal(existsSync(join(ws, 'src/extra.js')), true)

    // 甚至可以回滚回刚才自动创建的 pre-restore 安全检查点（验证回滚本身 100% 可逆！）
    const undoRestore = engine.restore({ cwd: ws, snapshotId: res.safetyCheckpointId })
    assert.equal(undoRestore.ok, true)
    assert.equal(readFileSync(join(ws, 'src/auth.js'), 'utf8'), 'BROKEN\n')
  } finally {
    cleanup()
  }
})

test('Full restore deletes extra AI files and prunes empty directories', () => {
  const { ws, home, cleanup } = makeEnv()
  try {
    writeFileSync(join(ws, 'src/app.js'), 'good\n')
    const engine = new AgentRewindEngine({ homeDir: home })
    const s1 = engine.checkpoint({ cwd: ws, label: 'clean' })

    unlinkSync(join(ws, 'src/app.js'))
    mkdirSync(join(ws, 'hallucinated/nested'), { recursive: true })
    writeFileSync(join(ws, 'hallucinated/nested/junk.js'), 'junk\n')

    const res = engine.restore({ cwd: ws, snapshotId: s1.id })
    assert.equal(res.restoredFiles.length, 1)
    assert.deepEqual(res.deletedFiles, ['hallucinated/nested/junk.js'])
    assert.equal(readFileSync(join(ws, 'src/app.js'), 'utf8'), 'good\n')
    assert.equal(existsSync(join(ws, 'hallucinated')), false)
  } finally {
    cleanup()
  }
})

test('Path traversal defense rejects malicious --only filters, tampered manifests, and symlinks', () => {
  const { root, ws, home, cleanup } = makeEnv()
  try {
    writeFileSync(join(ws, 'ok.txt'), 'safe\n')
    const engine = new AgentRewindEngine({ homeDir: home })
    const s1 = engine.checkpoint({ cwd: ws, label: 'safe' })

    // 1. 直接路径校验函数防护
    for (const bad of ['../escape.txt', 'src/../../escape.txt', '/etc/passwd', 'C:\\Windows\\win.ini', 'a\0b.txt']) {
      assert.throws(() => validateSafeRelativePath(ws, bad), (err) => err && err.code === 'PATH_TRAVERSAL')
    }

    // 2. --only 过滤中的路径穿越被拦截
    assert.throws(
      () => engine.restore({ cwd: ws, snapshotId: s1.id, only: '../outside.txt' }),
      (err) => err && err.code === 'PATH_TRAVERSAL',
    )

    // 3. 被恶意篡改的快照清单写入 ../escape.txt 在写盘前被拒绝
    const { snapshotsDir } = engine.vault.getVaultPaths(ws)
    const manifestPath = join(snapshotsDir, `${s1.id}.json`)
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    manifest.files['../evil.txt'] = { ...manifest.files['ok.txt'] }
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))

    assert.throws(
      () => engine.restore({ cwd: ws, snapshotId: s1.id }),
      (err) => err && err.code === 'PATH_TRAVERSAL',
    )
    assert.equal(existsSync(join(root, 'evil.txt')), false)

    // 4. 工作区内指向外部目录的符号链接写入防御
    const outsideDir = join(root, 'outside-dir')
    mkdirSync(outsideDir, { recursive: true })
    try {
      symlinkSync(outsideDir, join(ws, 'escape-link'))
      assert.throws(
        () => validateSafeRelativePath(ws, 'escape-link/pwned.txt'),
        (err) => err && err.code === 'PATH_TRAVERSAL',
      )
    } catch {
      // Windows 非管理员忽略 symlink 创建限制
    }
  } finally {
    cleanup()
  }
})

test('Garbage collection prunes old snapshots and sweeps unreferenced gzip blobs while preserving live refs', () => {
  const { ws, home, cleanup } = makeEnv()
  try {
    const engine = new AgentRewindEngine({ homeDir: home })

    writeFileSync(join(ws, 'shared.txt'), 'always stays the same\n')
    writeFileSync(join(ws, 'changing.txt'), 'version 1 - unique payload AAAAAAAAAAAAAAAAAA\n')
    engine.checkpoint({ cwd: ws, label: 's1' })

    writeFileSync(join(ws, 'changing.txt'), 'version 2 - unique payload BBBBBBBBBBBBBBBBBB\n')
    engine.checkpoint({ cwd: ws, label: 's2' })

    writeFileSync(join(ws, 'changing.txt'), 'version 3 - unique payload CCCCCCCCCCCCCCCCCC\n')
    const s3 = engine.checkpoint({ cwd: ws, label: 's3' })

    writeFileSync(join(ws, 'changing.txt'), 'version 4 - unique payload DDDDDDDDDDDDDDDDDD\n')
    const s4 = engine.checkpoint({ cwd: ws, label: 's4' })

    const before = engine.getStats({ cwd: ws })
    assert.equal(before.snapshotCount, 4)
    assert.equal(before.uniqueBlobs, 5) // 1 shared + 4 changing versions

    // Dry-run 不删除任何内容
    const dry = engine.gc({ cwd: ws, keepLast: 2, dryRun: true })
    assert.equal(dry.prunedSnapshots, 2)
    assert.equal(dry.removedBlobs, 2)
    assert.ok(dry.reclaimedBytes > 0)
    assert.equal(engine.getStats({ cwd: ws }).snapshotCount, 4)

    // 真正执行 GC 保留最近 2 个（s3, s4）
    const res = engine.gc({ cwd: ws, keepLast: 2 })
    assert.equal(res.prunedSnapshots, 2)
    assert.equal(res.keptSnapshots, 2)
    assert.equal(res.removedBlobs, 2)
    assert.equal(res.keptBlobs, 3) // shared + v3 + v4
    assert.ok(res.reclaimedBytes > 0)

    const remaining = engine.list({ cwd: ws })
    assert.deepEqual(remaining.map((s) => s.id), [s4.id, s3.id])

    // 确认保留的 s3 仍可正常完整恢复
    const restoreS3 = engine.restore({ cwd: ws, snapshotId: s3.id, skipSafetyCheckpoint: true })
    assert.equal(restoreS3.ok, true)
    assert.equal(readFileSync(join(ws, 'changing.txt'), 'utf8'), 'version 3 - unique payload CCCCCCCCCCCCCCCCCC\n')
  } finally {
    cleanup()
  }
})

test('Directory-prefix and glob --only restore plus unique snapshot ID prefix resolution', () => {
  const { ws, home, cleanup } = makeEnv()
  try {
    mkdirSync(join(ws, 'src/api'), { recursive: true })
    mkdirSync(join(ws, 'docs'), { recursive: true })
    writeFileSync(join(ws, 'src/api/users.js'), 'export const users = 1\n')
    writeFileSync(join(ws, 'src/api/orders.js'), 'export const orders = 1\n')
    writeFileSync(join(ws, 'docs/notes.md'), 'original doc\n')

    const engine = new AgentRewindEngine({ homeDir: home })
    const s1 = engine.checkpoint({ cwd: ws, label: 'prefix-test' })

    writeFileSync(join(ws, 'src/api/users.js'), 'corrupted\n')
    writeFileSync(join(ws, 'src/api/orders.js'), 'corrupted\n')
    writeFileSync(join(ws, 'src/api/junk.js'), 'unwanted\n')
    writeFileSync(join(ws, 'docs/notes.md'), 'human doc update\n')

    // 使用快照 ID 唯一前缀 + 目录前缀 --only 精准恢复 src/api/
    const shortPrefix = s1.id.slice(0, 14)
    const res = engine.restore({ cwd: ws, snapshotId: shortPrefix, only: 'src/api/' })
    assert.equal(res.snapshotId, s1.id)
    assert.equal(readFileSync(join(ws, 'src/api/users.js'), 'utf8'), 'export const users = 1\n')
    assert.equal(readFileSync(join(ws, 'src/api/orders.js'), 'utf8'), 'export const orders = 1\n')
    assert.equal(existsSync(join(ws, 'src/api/junk.js')), false)
    assert.equal(readFileSync(join(ws, 'docs/notes.md'), 'utf8'), 'human doc update\n')
  } finally {
    cleanup()
  }
})
