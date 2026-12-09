import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentRewindEngine, colorizeUnifiedDiff, formatUnifiedDiff } from '../src/index.js'

function makeEnv() {
  const root = mkdtempSync(join(tmpdir(), 'agentrewind-diff-test-'))
  const ws = join(root, 'workspace')
  const home = join(root, 'home')
  mkdirSync(join(ws, 'src'), { recursive: true })
  return { root, ws, home, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

test('Pure-JS Myers Unified Diff produces accurate hunks and line counts', () => {
  const oldText = ['line 1', 'line 2', 'line 3', 'line 4', 'line 5'].join('\n') + '\n'
  const newText = ['line 1', 'line 2', 'line THREE', 'line 4', 'line 5', 'line 6'].join('\n') + '\n'

  const res = formatUnifiedDiff('a/demo.txt', 'b/demo.txt', oldText, newText, { contextLines: 2 })
  assert.equal(res.insertions, 2)
  assert.equal(res.deletions, 1)
  assert.ok(res.unified.includes('--- a/demo.txt'))
  assert.ok(res.unified.includes('+++ b/demo.txt'))
  assert.ok(res.unified.includes('@@ '))
  assert.ok(res.unified.includes('-line 3'))
  assert.ok(res.unified.includes('+line THREE'))
  assert.ok(res.unified.includes('+line 6'))
})

test('Snapshot-to-snapshot and snapshot-to-live diff with file filtering and binary handling', () => {
  const { ws, home, cleanup } = makeEnv()
  try {
    writeFileSync(join(ws, 'src/auth.js'), 'export const auth = true\n')
    writeFileSync(join(ws, 'src/old.js'), 'export const old = 1\n')
    writeFileSync(join(ws, 'logo.bin'), Buffer.from([0x00, 0x01, 0x02, 0x03]))

    const engine = new AgentRewindEngine({ homeDir: home })
    const s1 = engine.checkpoint({ cwd: ws, label: 'v1' })

    writeFileSync(join(ws, 'src/auth.js'), 'export const auth = false\nexport const fixed = 1\n')
    unlinkSync(join(ws, 'src/old.js'))
    writeFileSync(join(ws, 'src/new.js'), 'export const added = 42\n')
    writeFileSync(join(ws, 'logo.bin'), Buffer.from([0x00, 0xff, 0xfe, 0xfd, 0x04]))

    // Live diff
    const liveDiff = engine.diff({ cwd: ws, fromId: s1.id, toId: 'live' })
    assert.equal(liveDiff.summary.filesChanged, 4)
    assert.equal(liveDiff.summary.added, 1)
    assert.equal(liveDiff.summary.modified, 2)
    assert.equal(liveDiff.summary.deleted, 1)
    assert.ok(liveDiff.unified.includes('Binary files a/logo.bin'))
    assert.ok(liveDiff.unified.includes('--- /dev/null'))
    assert.ok(liveDiff.unified.includes('+++ /dev/null'))

    // File-scoped diff
    const filtered = engine.diff({ cwd: ws, fromId: s1.id, toId: 'live', file: 'src/auth.js' })
    assert.equal(filtered.summary.filesChanged, 1)
    assert.equal(filtered.files[0].path, 'src/auth.js')

    // Snapshot-to-snapshot diff + ANSI coloring
    const s2 = engine.checkpoint({ cwd: ws, label: 'v2' })
    const snapDiff = engine.diff({ cwd: ws, fromId: s1.id, toId: s2.id })
    assert.equal(snapDiff.summary.filesChanged, 4)
    const colored = colorizeUnifiedDiff(snapDiff.unified, true)
    assert.ok(colored.includes('\x1b[32m+'))
    assert.ok(colored.includes('\x1b[31m-'))
  } finally {
    cleanup()
  }
})
