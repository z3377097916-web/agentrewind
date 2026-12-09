import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { runCli } from '../src/cli/main.js'

function captureCli(argv) {
  let stdout = ''
  let stderr = ''
  const outStream = new Writable({
    write(chunk, _enc, cb) {
      stdout += chunk.toString('utf8')
      cb()
    },
  })
  const errStream = new Writable({
    write(chunk, _enc, cb) {
      stderr += chunk.toString('utf8')
      cb()
    },
  })
  return runCli(argv, { stdout: outStream, stderr: errStream }).then((code) => ({ code, stdout, stderr }))
}

test('CLI demo --json verifies full non-Git time-machine pipeline', async () => {
  const res = await captureCli(['demo', '--json'])
  assert.equal(res.code, 0)
  const report = JSON.parse(res.stdout)
  assert.equal(report.ok, true)
  assert.equal(report.nonGitWorkspace, true)
  assert.equal(report.initialSnapshot.ignoredLogExcluded, true)
  assert.equal(report.chaosSnapshot.alerts[0].code, 'DELETION_SURGE')
  assert.equal(report.surgicalRestore.authRecovered, true)
  assert.equal(report.surgicalRestore.humanEditPreserved, true)
  assert.equal(report.fullRestore.binaryIntact, true)
  assert.equal(report.safetyCheckpointsCreated, 2)
})

test('CLI end-to-end commands: checkpoint, list, status, diff, restore (--dry-run & --only), gc, --version, --help', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agentrewind-cli-test-'))
  const ws = join(root, 'proj')
  const home = join(root, 'home')
  mkdirSync(ws, { recursive: true })

  try {
    const ver = await captureCli(['--version'])
    assert.equal(ver.code, 0)
    assert.equal(ver.stdout.trim(), '1.0.0')

    const help = await captureCli(['--help'])
    assert.equal(help.code, 0)
    assert.ok(help.stdout.includes('agentrewind <command>'))

    writeFileSync(join(ws, 'a.js'), 'const a = 1\n')
    writeFileSync(join(ws, 'b.js'), 'const b = 2\n')

    const ck = await captureCli(['checkpoint', 'cli-base', '--cwd', ws, '--home', home, '--json'])
    assert.equal(ck.code, 0)
    const snap = JSON.parse(ck.stdout)
    assert.equal(snap.label, 'cli-base')

    writeFileSync(join(ws, 'a.js'), 'const a = 999\n')
    writeFileSync(join(ws, 'b.js'), 'const b = 888\n')

    const status = await captureCli(['status', '--cwd', ws, '--home', home, '--json'])
    assert.equal(status.code, 0)
    assert.equal(JSON.parse(status.stdout).status.delta.modified.length, 2)

    const diff = await captureCli(['diff', snap.id, '--cwd', ws, '--home', home, '--no-color'])
    assert.equal(diff.code, 0)
    assert.ok(diff.stdout.includes('+const a = 999'))

    const dry = await captureCli(['restore', snap.id, '--only', 'a.js', '--dry-run', '--cwd', ws, '--home', home, '--json'])
    assert.equal(dry.code, 0)
    assert.equal(JSON.parse(dry.stdout).dryRun, true)
    assert.equal(readFileSync(join(ws, 'a.js'), 'utf8'), 'const a = 999\n')

    const surgical = await captureCli(['restore', snap.id, '--only', 'a.js', '--cwd', ws, '--home', home, '--json'])
    assert.equal(surgical.code, 0)
    assert.equal(readFileSync(join(ws, 'a.js'), 'utf8'), 'const a = 1\n')
    assert.equal(readFileSync(join(ws, 'b.js'), 'utf8'), 'const b = 888\n')

    const list = await captureCli(['list', '--cwd', ws, '--home', home, '--json'])
    assert.equal(list.code, 0)
    assert.equal(JSON.parse(list.stdout).snapshots.length, 2)

    const gc = await captureCli(['gc', '--keep', '1', '--cwd', ws, '--home', home, '--json'])
    assert.equal(gc.code, 0)
    assert.equal(JSON.parse(gc.stdout).prunedSnapshots, 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('package.json maintains strict zero runtime dependencies and pure ESM configuration', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.dependencies, undefined)
  assert.equal(pkg.scripts.test, 'node --test')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
})
