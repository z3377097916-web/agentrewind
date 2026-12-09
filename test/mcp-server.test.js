import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { AgentRewindEngine, startMcpServer } from '../src/index.js'

function makeEnv() {
  const root = mkdtempSync(join(tmpdir(), 'agentrewind-mcp-test-'))
  const ws = join(root, 'workspace')
  const home = join(root, 'home')
  mkdirSync(ws, { recursive: true })
  return { root, ws, home, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

function createNdjsonHarness(engine) {
  const input = new PassThrough()
  const output = new PassThrough()
  const pending = new Map()
  let buf = ''

  output.on('data', (chunk) => {
    buf += chunk.toString('utf8')
    let idx
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim()
      buf = buf.slice(idx + 1)
      if (!line) continue
      const msg = JSON.parse(line)
      const resolver = pending.get(msg.id)
      if (resolver) {
        pending.delete(msg.id)
        resolver(msg)
      }
    }
  })

  startMcpServer({ engine, input, output, stderr: false })

  let nextId = 1
  const request = (method, params = {}) => new Promise((resolve) => {
    const id = nextId++
    pending.set(id, resolve)
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  })

  return { request, close: () => { input.end(); output.end() } }
}

function createContentLengthHarness(engine) {
  const input = new PassThrough()
  const output = new PassThrough()
  const pending = new Map()
  let buf = Buffer.alloc(0)

  output.on('data', (chunk) => {
    buf = Buffer.concat([buf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)])
    while (true) {
      const sep = buf.indexOf('\r\n\r\n')
      if (sep < 0) break
      const header = buf.subarray(0, sep).toString('utf8')
      const m = header.match(/Content-Length:\s*(\d+)/i)
      if (!m) break
      const len = Number.parseInt(m[1], 10)
      const total = sep + 4 + len
      if (buf.length < total) break
      const body = buf.subarray(sep + 4, total).toString('utf8')
      buf = buf.subarray(total)
      const msg = JSON.parse(body)
      const resolver = pending.get(msg.id)
      if (resolver) {
        pending.delete(msg.id)
        resolver(msg)
      }
    }
  })

  startMcpServer({ engine, input, output, stderr: false })

  let nextId = 1
  const request = (method, params = {}) => new Promise((resolve) => {
    const id = nextId++
    pending.set(id, resolve)
    const body = JSON.stringify({ jsonrpc: '2.0', id, method, params })
    input.write(`Content-Length: ${Buffer.byteLength(body, 'utf8')}\r\n\r\n${body}`)
  })

  return { request, close: () => { input.end(); output.end() } }
}

function parseToolJson(mcpResponse) {
  const text = mcpResponse.result.content[0].text
  const splitIdx = text.indexOf('\n\n')
  return JSON.parse(text.slice(splitIdx + 2))
}

test('MCP Server NDJSON E2E covers initialize, 6 rewind_* tools, surgical restore & GC', async () => {
  const { ws, home, cleanup } = makeEnv()
  const engine = new AgentRewindEngine({ homeDir: home })
  const client = createNdjsonHarness(engine)
  try {
    writeFileSync(join(ws, 'app.js'), 'console.log("v1")\n')
    writeFileSync(join(ws, 'keep.txt'), 'keep v1\n')

    const init = await client.request('initialize', { protocolVersion: '2025-03-26' })
    assert.equal(init.result.serverInfo.name, 'agentrewind')

    const listRes = await client.request('tools/list')
    const names = listRes.result.tools.map((t) => t.name)
    assert.deepEqual(names, [
      'rewind_checkpoint',
      'rewind_list',
      'rewind_diff',
      'rewind_restore',
      'rewind_status',
      'rewind_gc',
    ])

    const ck = await client.request('tools/call', {
      name: 'rewind_checkpoint',
      arguments: { label: 'mcp-v1', cwd: ws },
    })
    assert.equal(ck.result.isError, false)
    const ckData = parseToolJson(ck)
    assert.equal(ckData.label, 'mcp-v1')

    writeFileSync(join(ws, 'app.js'), 'console.log("BROKEN")\n')
    writeFileSync(join(ws, 'keep.txt'), 'keep human edit\n')

    const statusRes = await client.request('tools/call', {
      name: 'rewind_status',
      arguments: { cwd: ws },
    })
    const statusData = parseToolJson(statusRes)
    assert.equal(statusData.status.clean, false)
    assert.equal(statusData.status.delta.modified.length, 2)

    const diffRes = await client.request('tools/call', {
      name: 'rewind_diff',
      arguments: { from_id: ckData.id, cwd: ws, file: 'app.js' },
    })
    const diffData = parseToolJson(diffRes)
    assert.equal(diffData.summary.filesChanged, 1)
    assert.ok(diffData.unified.includes('+console.log("BROKEN")'))

    const restoreRes = await client.request('tools/call', {
      name: 'rewind_restore',
      arguments: { snapshot_id: ckData.id, only: 'app.js', cwd: ws },
    })
    const restoreData = parseToolJson(restoreRes)
    assert.equal(restoreData.ok, true)
    assert.ok(restoreData.safetyCheckpointId)
    assert.equal(readFileSync(join(ws, 'app.js'), 'utf8'), 'console.log("v1")\n')
    assert.equal(readFileSync(join(ws, 'keep.txt'), 'utf8'), 'keep human edit\n')

    const snapsRes = await client.request('tools/call', {
      name: 'rewind_list',
      arguments: { cwd: ws, limit: 10 },
    })
    const snapsData = parseToolJson(snapsRes)
    assert.equal(snapsData.snapshots.length, 2) // mcp-v1 + pre-restore

    const gcRes = await client.request('tools/call', {
      name: 'rewind_gc',
      arguments: { cwd: ws, keep_last: 1 },
    })
    const gcData = parseToolJson(gcRes)
    assert.equal(gcData.prunedSnapshots, 1)
  } finally {
    client.close()
    cleanup()
  }
})

test('MCP Server auto-detects and mirrors Content-Length framing and reports unknown methods', async () => {
  const { ws, home, cleanup } = makeEnv()
  const engine = new AgentRewindEngine({ homeDir: home })
  const client = createContentLengthHarness(engine)
  try {
    const ping = await client.request('ping')
    assert.deepEqual(ping.result, {})

    const missing = await client.request('unknown/method')
    assert.equal(missing.error.code, -32601)

    const badToolCall = await client.request('tools/call', {
      name: 'rewind_restore',
      arguments: { cwd: ws },
    })
    assert.equal(badToolCall.result.isError, true)
  } finally {
    client.close()
    cleanup()
  }
})

test('MCP Server returns JSON-RPC -32700 parse error on malformed JSON input', async () => {
  const { home, cleanup } = makeEnv()
  const engine = new AgentRewindEngine({ homeDir: home })
  const input = new PassThrough()
  const output = new PassThrough()
  startMcpServer({ engine, input, output, stderr: false })

  try {
    const responsePromise = new Promise((resolve) => {
      output.once('data', (chunk) => resolve(JSON.parse(chunk.toString('utf8').trim())))
    })
    input.write('{not valid json\n')
    const msg = await responsePromise
    assert.equal(msg.error.code, -32700)
  } finally {
    input.end()
    output.end()
    cleanup()
  }
})
