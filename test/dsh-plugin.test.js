import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as plugin from '../src/dsh/plugin.js'

test('DSH Cordis plugin registers 6 native rewind_* tools, executes cleanly, exposes 0 HTTP routes, and disposes via ctx.effect', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agentrewind-dsh-test-'))
  const ws = join(root, 'workspace')
  const home = join(root, 'home')
  mkdirSync(ws, { recursive: true })
  writeFileSync(join(ws, 'index.js'), 'export const ok = true\n')

  try {
    assert.equal(plugin.name, 'agentrewind')
    assert.deepEqual(plugin.inject, ['tools'])

    const registered = new Map()
    const disposed = []
    let effectCleanup = null

    const mockCtx = {
      logger: { info: () => {}, warn: () => {} },
      tools: {
        register(def) {
          registered.set(def.name, def)
          return () => {
            disposed.push(def.name)
            registered.delete(def.name)
          }
        },
      },
      effect(fn) {
        effectCleanup = fn()
      },
      // 故意提供会报错的 server 钩子，确保插件绝不挂载任何无鉴权 HTTP 路由
      server: {
        get() { throw new Error('DSH plugin must not register HTTP routes') },
        post() { throw new Error('DSH plugin must not register HTTP routes') },
      },
    }

    const res = await plugin.apply(mockCtx, {
      homeDir: home,
      _defineTool: (spec) => spec,
    })

    assert.equal(res.registered, 6)
    assert.deepEqual([...registered.keys()], [
      'rewind_checkpoint',
      'rewind_list',
      'rewind_diff',
      'rewind_restore',
      'rewind_status',
      'rewind_gc',
    ])

    // 通过 exec.cwd 调用工具端到端测试
    const ck = await registered.get('rewind_checkpoint').execute({ label: 'dsh-snap' }, { cwd: ws })
    assert.equal(ck.ok, true)
    const ckPayload = JSON.parse(ck.dataJson)

    writeFileSync(join(ws, 'index.js'), 'export const ok = false\n')

    const diffOut = await registered.get('rewind_diff').execute({ from_id: ckPayload.id }, { cwd: ws })
    assert.equal(diffOut.ok, true)
    assert.ok(JSON.parse(diffOut.dataJson).unified.includes('+export const ok = false'))

    const restOut = await registered.get('rewind_restore').execute({ snapshot_id: ckPayload.id }, { cwd: ws })
    assert.equal(restOut.ok, true)
    assert.equal(readFileSync(join(ws, 'index.js'), 'utf8'), 'export const ok = true\n')

    // 卸载时 ctx.effect 清理器应完整注销所有 6 个工具
    assert.equal(typeof effectCleanup, 'function')
    effectCleanup()
    assert.equal(disposed.length, 6)
    assert.equal(registered.size, 0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
