import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { AgentRewindEngine, SnapshotVault } from '../src/index.js'

function makeEnv() {
  const root = mkdtempSync(join(tmpdir(), 'agentrewind-vault-test-'))
  const ws = join(root, 'workspace')
  const home = join(root, 'home')
  mkdirSync(ws, { recursive: true })
  return { root, ws, home, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

test('SHA-256 content-addressable blob deduplication across repeated snapshots', () => {
  const { ws, home, cleanup } = makeEnv()
  try {
    writeFileSync(join(ws, 'a.txt'), 'identical content across snapshots\n')
    writeFileSync(join(ws, 'b.txt'), 'identical content across snapshots\n') // 同内容不同文件名也去重
    writeFileSync(join(ws, 'c.txt'), 'unique third file\n')

    const engine = new AgentRewindEngine({ homeDir: home })
    const s1 = engine.checkpoint({ cwd: ws, label: 'snap-1' })
    assert.equal(s1.stats.fileCount, 3)
    assert.equal(s1.stats.newBlobs, 2) // a.txt & b.txt 共享同一 SHA-256 blob
    assert.equal(s1.stats.reusedBlobs, 1)

    // 连续拍 8 个无变化快照，全部命中已有 blob，不产生任何新块
    for (let i = 2; i <= 9; i += 1) {
      const s = engine.checkpoint({ cwd: ws, label: `snap-${i}` })
      assert.equal(s.stats.newBlobs, 0)
      assert.equal(s.stats.reusedBlobs, 3)
    }

    const stats = engine.getStats({ cwd: ws })
    assert.equal(stats.snapshotCount, 9)
    assert.equal(stats.uniqueBlobs, 2)
    assert.ok(stats.dedupRatio > 0.5, `Expected dedupRatio > 0.5, got ${stats.dedupRatio}`)
  } finally {
    cleanup()
  }
})

test('Binary file preservation and binary detection', () => {
  const { ws, home, cleanup } = makeEnv()
  try {
    const rawBin = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00, 0xff, 0xfe, 0xde, 0xad, 0xbe, 0xef, 0x01])
    writeFileSync(join(ws, 'image.bin'), rawBin)
    writeFileSync(join(ws, 'readme.txt'), 'plain utf8 text\n')

    const vault = new SnapshotVault({ homeDir: home })
    const snap = vault.checkpoint({ cwd: ws, label: 'bin-check' })
    assert.equal(snap.files['image.bin'].binary, true)
    assert.equal(snap.files['readme.txt'].binary, false)

    const loaded = vault.readBlob(ws, snap.files['image.bin'].sha256)
    assert.ok(loaded.equals(rawBin))
  } finally {
    cleanup()
  }
})

test('Default ignore rules and .gitignore patterns (including negation and subdirs)', () => {
  const { ws, home, cleanup } = makeEnv()
  try {
    mkdirSync(join(ws, '.git'), { recursive: true })
    mkdirSync(join(ws, 'node_modules/pkg'), { recursive: true })
    mkdirSync(join(ws, 'dist'), { recursive: true })
    mkdirSync(join(ws, '.venv/bin'), { recursive: true })
    mkdirSync(join(ws, '__pycache__'), { recursive: true })
    mkdirSync(join(ws, 'logs'), { recursive: true })
    mkdirSync(join(ws, 'src'), { recursive: true })

    writeFileSync(join(ws, '.gitignore'), '*.log\n!keep.log\ncache/\n')
    writeFileSync(join(ws, '.git/HEAD'), 'ref: refs/heads/main\n')
    writeFileSync(join(ws, 'node_modules/pkg/index.js'), 'module.exports = 1\n')
    writeFileSync(join(ws, 'dist/bundle.js'), 'bundle\n')
    writeFileSync(join(ws, '.venv/bin/python'), 'py\n')
    writeFileSync(join(ws, '__pycache__/a.pyc'), 'pyc\n')
    writeFileSync(join(ws, '.DS_Store'), 'mac\n')
    writeFileSync(join(ws, 'app.log'), 'ignored log\n')
    writeFileSync(join(ws, 'keep.log'), 'kept log via negation\n')
    mkdirSync(join(ws, 'cache'), { recursive: true })
    writeFileSync(join(ws, 'cache/temp.dat'), 'ignored dir\n')
    writeFileSync(join(ws, 'src/main.js'), 'console.log("hi")\n')

    const engine = new AgentRewindEngine({ homeDir: home })
    const snap = engine.checkpoint({ cwd: ws, label: 'ignores' })
    const keys = Object.keys(snap.files).sort()

    assert.deepEqual(keys, ['.gitignore', 'keep.log', 'src/main.js'])
  } finally {
    cleanup()
  }
})

test('DELETION_SURGE alert triggers on sudden mass deletion in checkpoint and live status', () => {
  const { ws, home, cleanup } = makeEnv()
  try {
    for (const name of ['a.js', 'b.js', 'c.js', 'd.js', 'e.js']) {
      writeFileSync(join(ws, name), `export const ${name[0]} = 1\n`)
    }
    const engine = new AgentRewindEngine({ homeDir: home })
    const s1 = engine.checkpoint({ cwd: ws, label: 'clean' })
    assert.equal(s1.alerts.length, 0)

    // 删除 3/5 (60%) 触发 DELETION_SURGE
    unlinkSync(join(ws, 'a.js'))
    unlinkSync(join(ws, 'b.js'))
    unlinkSync(join(ws, 'c.js'))

    const live = engine.status({ cwd: ws })
    assert.equal(live.alerts.length, 1)
    assert.equal(live.alerts[0].code, 'DELETION_SURGE')
    assert.equal(live.alerts[0].deletedCount, 3)

    const s2 = engine.checkpoint({ cwd: ws, label: 'after-wipe' })
    assert.equal(s2.alerts.length, 1)
    assert.equal(s2.alerts[0].code, 'DELETION_SURGE')
    assert.equal(s2.delta.deleted.length, 3)
    assert.ok(s2.delta.bytesDelta < 0)
  } finally {
    cleanup()
  }
})

test('Blob SHA-256 tamper detection fails cleanly with BLOB_CORRUPT', () => {
  const { ws, home, cleanup } = makeEnv()
  try {
    writeFileSync(join(ws, 'secret.txt'), 'original authentic content\n')
    const vault = new SnapshotVault({ homeDir: home })
    const snap = vault.checkpoint({ cwd: ws, label: 'authentic' })
    const hash = snap.files['secret.txt'].sha256
    const { blobsDir } = vault.getVaultPaths(ws)
    const blobPath = vault.getBlobPath(blobsDir, hash)

    // 篡改底层 gzip 块内容
    writeFileSync(blobPath, gzipSync(Buffer.from('tampered evil content\n')))

    assert.throws(() => vault.readBlob(ws, hash), (err) => err && err.code === 'BLOB_CORRUPT')
  } finally {
    cleanup()
  }
})

test('Workspace scan skips symbolic links safely', () => {
  const { root, ws, home, cleanup } = makeEnv()
  try {
    const outside = join(root, 'outside.txt')
    writeFileSync(outside, 'outside secret')
    writeFileSync(join(ws, 'inside.txt'), 'inside ok')
    try {
      symlinkSync(outside, join(ws, 'link.txt'))
    } catch {
      // Windows 无管理员权限创建符号链接时跳过断言
      return
    }

    const engine = new AgentRewindEngine({ homeDir: home })
    const snap = engine.checkpoint({ cwd: ws, label: 'symlink-skip' })
    assert.deepEqual(Object.keys(snap.files), ['inside.txt'])
  } finally {
    cleanup()
  }
})
