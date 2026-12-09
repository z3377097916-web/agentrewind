/**
 * AgentRewind Time-Travel Web UI 本地控制台服务器。
 * 安全设计（零暴露、防跨站）：
 * - 默认强制仅绑定 127.0.0.1
 * - 每次启动生成 256-bit 随机 Bearer Token（timingSafeEqual 常量时间比对）
 * - 严格验证 Origin 头，拒绝任何来自第三方网页的跨站请求
 * - 锁定在启动时绑定的目标工作区根目录，不接受外部篡改任意路径
 * - 提供 SSE 实时事件流 + 时间线浏览 + 删除激增告警 + 彩色 Diff 审阅 + 一键 Dry-Run / 全量或单文件手术级回滚
 */

import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AgentRewindEngine } from '../core/engine.js'
import { normalizeWorkspacePath } from '../core/paths.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const DASHBOARD_TEMPLATE = readFileSync(join(__dirname, 'dashboard.html'), 'utf8')

function safeTokenMatch(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false
  const a = Buffer.from(provided, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

function isAllowedOrigin(origin, host, port) {
  if (!origin) return true
  const allowed = new Set([
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
    `http://${host}:${port}`,
  ])
  return allowed.has(origin)
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = []
    let total = 0
    req.on('data', (chunk) => {
      total += chunk.length
      if (total > maxBytes) {
        const err = new Error('Request body exceeds 1MB limit')
        err.statusCode = 413
        rejectPromise(err)
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (chunks.length === 0) return resolvePromise({})
      try {
        resolvePromise(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        const err = new Error('Invalid JSON body')
        err.statusCode = 400
        rejectPromise(err)
      }
    })
    req.on('error', rejectPromise)
  })
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(body)
}

function renderLockedHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>AgentRewind Time-Travel Console — Auth Required</title>
  <style>
    body { margin:0; min-height:100vh; display:grid; place-items:center; background:#070B14; color:#e2e8f0; font-family:ui-sans-serif,system-ui,sans-serif; }
    .card { width:min(430px,90vw); padding:28px; border-radius:16px; background:#0F172A; border:1px solid #1E293B; box-shadow:0 24px 64px rgba(0,0,0,.5); }
    h1 { margin:0 0 8px; font-size:20px; color:#f8fafc; }
    p { margin:0 0 18px; color:#94a3b8; font-size:14px; line-height:1.55; }
    input { width:100%; box-sizing:border-box; padding:10px 12px; border-radius:10px; border:1px solid #334155; background:#091020; color:#f8fafc; font-family:ui-monospace,monospace; font-size:13px; }
    button { margin-top:12px; width:100%; padding:10px; border:0; border-radius:10px; background:linear-gradient(135deg,#22D3EE,#34D399); color:#06121C; font-weight:700; cursor:pointer; }
  </style>
</head>
<body>
  <div class="card">
    <h1>AgentRewind Time-Travel Console</h1>
    <p>Local 256-bit Bearer authentication is enabled to protect your workspace from cross-site browser requests. Paste the session token printed in your terminal:</p>
    <form onsubmit="event.preventDefault(); location.href='/?token='+encodeURIComponent(document.getElementById('tok').value.trim())">
      <input id="tok" placeholder="64-character hex token" autocomplete="off" required />
      <button type="submit">Unlock Time Machine</button>
    </form>
  </div>
</body>
</html>`
}

export async function startTimeTravelUi(options = {}) {
  const engine = options.engine || new AgentRewindEngine(options)
  const workspace = normalizeWorkspacePath(options.cwd || process.cwd())
  const host = options.host || '127.0.0.1'
  const requestedPort = options.port ?? 4328
  const authToken = options.authToken || randomBytes(32).toString('hex')
  const sseClients = new Set()

  let boundPort = requestedPort

  const broadcast = (event) => {
    const line = `data: ${JSON.stringify(event)}\n\n`
    for (const res of sseClients) {
      try {
        res.write(line)
      } catch {
        sseClients.delete(res)
      }
    }
  }
  engine.events.on('event', broadcast)

  const heartbeat = setInterval(() => {
    for (const res of sseClients) {
      try {
        res.write(': heartbeat\n\n')
      } catch {
        sseClients.delete(res)
      }
    }
  }, 20_000)
  if (typeof heartbeat.unref === 'function') heartbeat.unref()

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${host}:${boundPort}`)
    const origin = req.headers.origin

    // 严格校验 Origin，阻断任何第三方网页跨站调用本地接口
    if (!isAllowedOrigin(origin, host, boundPort)) {
      sendJson(res, 403, { ok: false, error: 'Forbidden cross-origin request' })
      return
    }

    if (req.method === 'GET' && url.pathname === '/') {
      const provided = url.searchParams.get('token') || ''
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'",
      })
      if (!safeTokenMatch(provided, authToken)) {
        res.end(renderLockedHtml())
        return
      }
      const html = DASHBOARD_TEMPLATE.replace('__AGENTREWIND_TOKEN__', authToken)
      res.end(html)
      return
    }

    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, { ok: true, service: 'agentrewind-time-travel-ui' })
      return
    }

    if (url.pathname.startsWith('/api/')) {
      const authHeader = String(req.headers.authorization || '')
      const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
      const queryToken = req.method === 'GET' && url.pathname === '/api/events'
        ? (url.searchParams.get('token') || '')
        : ''
      if (!safeTokenMatch(bearer || queryToken, authToken)) {
        sendJson(res, 401, { ok: false, error: 'Unauthorized: valid Bearer token required' })
        return
      }

      try {
        if (req.method === 'GET' && url.pathname === '/api/state') {
          const limit = Number.parseInt(url.searchParams.get('limit') || '50', 10)
          sendJson(res, 200, {
            ok: true,
            workspace,
            status: engine.status({ cwd: workspace }),
            stats: engine.getStats({ cwd: workspace }),
            snapshots: engine.list({ cwd: workspace, limit: Number.isNaN(limit) ? 50 : limit }),
          })
          return
        }

        if (req.method === 'GET' && url.pathname === '/api/events') {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
          })
          res.write(`data: ${JSON.stringify({ type: 'connected', workspace, timestamp: new Date().toISOString() })}\n\n`)
          sseClients.add(res)
          req.on('close', () => sseClients.delete(res))
          return
        }

        if (req.method === 'POST' && url.pathname === '/api/checkpoint') {
          const body = await readJsonBody(req)
          const snap = engine.checkpoint({
            cwd: workspace,
            label: typeof body.label === 'string' ? body.label : '',
          })
          sendJson(res, 200, { ok: true, snapshot: snap })
          return
        }

        if (req.method === 'GET' && url.pathname === '/api/diff') {
          const fromId = url.searchParams.get('from') || 'latest'
          const toId = url.searchParams.get('to') || 'live'
          const file = url.searchParams.get('file') || null
          const diff = engine.diff({ cwd: workspace, fromId, toId, file })
          sendJson(res, 200, { ok: true, diff })
          return
        }

        if (req.method === 'POST' && url.pathname === '/api/restore') {
          const body = await readJsonBody(req)
          const result = engine.restore({
            cwd: workspace,
            snapshotId: body.snapshotId,
            only: body.only || null,
            dryRun: Boolean(body.dryRun),
            deleteExtra: body.deleteExtra === undefined ? true : Boolean(body.deleteExtra),
          })
          sendJson(res, 200, result)
          return
        }

        if (req.method === 'POST' && url.pathname === '/api/gc') {
          const body = await readJsonBody(req)
          const result = engine.gc({
            cwd: workspace,
            keepLast: body.keepLast === undefined ? 20 : body.keepLast,
            dryRun: Boolean(body.dryRun),
          })
          sendJson(res, 200, result)
          return
        }

        sendJson(res, 404, { ok: false, error: 'API route not found' })
        return
      } catch (error) {
        const status = error && error.statusCode
          ? error.statusCode
          : (error && (
              error.code === 'PATH_TRAVERSAL' ||
              error.code === 'INVALID_SNAPSHOT_ID' ||
              error.code === 'MISSING_SNAPSHOT_ID' ||
              error.code === 'INVALID_GC_OPTION'
            )
            ? 400
            : (error && error.code === 'SNAPSHOT_NOT_FOUND' ? 404 : 500))
        sendJson(res, status, {
          ok: false,
          code: error && error.code ? error.code : 'INTERNAL_ERROR',
          error: error instanceof Error ? error.message : String(error),
        })
        return
      }
    }

    sendJson(res, 404, { ok: false, error: 'Not found' })
  })

  await new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise)
    server.listen(requestedPort, host, () => {
      server.removeListener('error', rejectPromise)
      const addr = server.address()
      boundPort = typeof addr === 'object' && addr ? addr.port : requestedPort
      resolvePromise()
    })
  })

  const baseUrl = `http://${host}:${boundPort}`
  const accessUrl = `${baseUrl}/?token=${authToken}`

  return {
    server,
    workspace,
    host,
    port: boundPort,
    authToken,
    baseUrl,
    accessUrl,
    close: async () => {
      clearInterval(heartbeat)
      engine.events.off('event', broadcast)
      for (const client of sseClients) {
        try {
          client.end()
        } catch {
          // 忽略
        }
      }
      sseClients.clear()
      await new Promise((resolveClose) => server.close(() => resolveClose()))
    },
  }
}
