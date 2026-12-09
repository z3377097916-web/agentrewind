import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentRewindEngine, startTimeTravelUi } from '../src/index.js'

test('Time-Travel Web UI enforces 127.0.0.1, 256-bit Bearer auth, strict Origin CSRF check, API & SSE stream', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agentrewind-ui-test-'))
  const ws = join(root, 'workspace')
  const home = join(root, 'home')
  mkdirSync(ws, { recursive: true })
  writeFileSync(join(ws, 'main.js'), 'export const version = 1\n')

  const engine = new AgentRewindEngine({ homeDir: home })
  const ui = await startTimeTravelUi({ engine, cwd: ws, port: 0 })

  try {
    assert.equal(ui.host, '127.0.0.1')
    assert.equal(ui.authToken.length, 64)

    // 1. 无 token 访问首页显示解锁页（不泄漏 token）
    const lockedRes = await fetch(ui.baseUrl)
    const lockedHtml = await lockedRes.text()
    assert.equal(lockedRes.status, 200)
    assert.ok(lockedHtml.includes('Unlock Time Machine'))
    assert.ok(!lockedHtml.includes(ui.authToken))

    // 2. 合法 token 访问首页加载完整控制台
    const unlockedRes = await fetch(ui.accessUrl)
    const unlockedHtml = await unlockedRes.text()
    assert.equal(unlockedRes.status, 200)
    assert.ok(unlockedHtml.includes('Checkpoint Timeline'))

    // 3. 无 Bearer 访问 /api/state 返回 401
    const unauth = await fetch(`${ui.baseUrl}/api/state`)
    assert.equal(unauth.status, 401)

    // 4. 恶意第三方 Origin 跨站请求返回 403
    const csrf = await fetch(`${ui.baseUrl}/api/state`, {
      headers: {
        Authorization: `Bearer ${ui.authToken}`,
        Origin: 'https://evil.attacker.example',
      },
    })
    assert.equal(csrf.status, 403)

    // 5. 合法鉴权调用完整 API 流程：checkpoint -> edit -> diff -> restore -> gc
    const headers = {
      Authorization: `Bearer ${ui.authToken}`,
      'Content-Type': 'application/json',
      Origin: ui.baseUrl,
    }

    const ckRes = await fetch(`${ui.baseUrl}/api/checkpoint`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ label: 'ui-snap-1' }),
    })
    const ckJson = await ckRes.json()
    assert.equal(ckRes.status, 200)
    assert.equal(ckJson.ok, true)

    writeFileSync(join(ws, 'main.js'), 'export const version = 999\n')

    const diffRes = await fetch(`${ui.baseUrl}/api/diff?from=${encodeURIComponent(ckJson.snapshot.id)}&to=live`, { headers })
    const diffJson = await diffRes.json()
    assert.equal(diffRes.status, 200)
    assert.equal(diffJson.diff.summary.filesChanged, 1)

    const restRes = await fetch(`${ui.baseUrl}/api/restore`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ snapshotId: ckJson.snapshot.id, only: 'main.js' }),
    })
    const restJson = await restRes.json()
    assert.equal(restRes.status, 200)
    assert.equal(restJson.ok, true)
    assert.equal(readFileSync(join(ws, 'main.js'), 'utf8'), 'export const version = 1\n')

    // 6. 验证 SSE 实时事件流推送
    const ac = new AbortController()
    const sseRes = await fetch(`${ui.baseUrl}/api/events?token=${ui.authToken}`, { signal: ac.signal })
    assert.equal(sseRes.status, 200)
    const reader = sseRes.body.getReader()
    const firstChunk = await reader.read()
    const firstText = Buffer.from(firstChunk.value).toString('utf8')
    assert.ok(firstText.includes('"type":"connected"'))

    // 触发一次新的 checkpoint 并验证 SSE 收到广播
    engine.checkpoint({ cwd: ws, label: 'sse-live-push' })
    const secondChunk = await reader.read()
    const secondText = Buffer.from(secondChunk.value).toString('utf8')
    assert.ok(secondText.includes('"type":"checkpoint"'))
    assert.ok(secondText.includes('sse-live-push'))
    ac.abort()
  } finally {
    await ui.close()
    rmSync(root, { recursive: true, force: true })
  }
})
