/**
 * AgentRewind 标准 MCP Server（stdio 模式）。
 * 可直接被 Codex CLI、Claude Code、Gemini CLI、Cursor、Antigravity、Windsurf、Cline 等任意 MCP 客户端拉起。
 */

import { AgentRewindEngine } from '../core/engine.js'
import { MCP_PROTOCOL_VERSION, StdioJsonRpcTransport } from './protocol.js'
import { executeMcpTool, MCP_TOOLS } from './tools.js'

export const SERVER_INFO = Object.freeze({
  name: 'agentrewind',
  version: '1.0.0',
})

/**
 * 创建并启动 MCP stdio 服务器实例。
 */
export function startMcpServer(options = {}) {
  const engine = options.engine || new AgentRewindEngine(options)
  const input = options.input || process.stdin
  const output = options.output || process.stdout

  const transport = new StdioJsonRpcTransport({
    input,
    output,
    onError: (err) => {
      if (options.stderr !== false) {
        process.stderr.write(`[agentrewind-mcp] transport error: ${err instanceof Error ? err.message : String(err)}\n`)
      }
    },
    onMessage: async (msg) => {
      await handleJsonRpcMessage(msg, transport, engine)
    },
  })

  transport.start()
  return { transport, engine }
}

async function handleJsonRpcMessage(msg, transport, engine) {
  if (!msg || typeof msg !== 'object') return
  const { id, method, params } = msg
  const isNotification = id === undefined || id === null

  const reply = (result) => {
    if (!isNotification) {
      transport.send({ jsonrpc: '2.0', id, result })
    }
  }

  const fail = (code, message, data) => {
    if (!isNotification) {
      transport.send({
        jsonrpc: '2.0',
        id,
        error: data === undefined ? { code, message } : { code, message, data },
      })
    }
  }

  try {
    switch (method) {
      case 'initialize': {
        const requestedVersion = params && typeof params.protocolVersion === 'string'
          ? params.protocolVersion
          : MCP_PROTOCOL_VERSION
        reply({
          protocolVersion: requestedVersion,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: SERVER_INFO,
          instructions:
            'AgentRewind is a Git-independent content-addressable time machine for AI coding agents. ' +
            'Call rewind_checkpoint before risky multi-file refactors, rewind_status or rewind_diff to inspect changes and DELETION_SURGE alerts, ' +
            'and rewind_restore (full or surgical `only` path) to revert cleanly with an automatic pre-restore safety checkpoint.',
        })
        return
      }

      case 'notifications/initialized':
      case 'initialized':
        return

      case 'ping':
        reply({})
        return

      case 'tools/list':
        reply({ tools: MCP_TOOLS })
        return

      case 'tools/call': {
        const toolName = params && typeof params.name === 'string' ? params.name : ''
        const toolArgs = params && typeof params.arguments === 'object' ? params.arguments : {}
        if (!toolName) {
          fail(-32602, 'Invalid params: missing tool name')
          return
        }
        const result = await executeMcpTool(engine, toolName, toolArgs)
        reply(result)
        return
      }

      case 'resources/list':
        reply({ resources: [] })
        return

      case 'prompts/list':
        reply({ prompts: [] })
        return

      default:
        if (!isNotification) {
          fail(-32601, `Method not found: ${String(method)}`)
        }
    }
  } catch (error) {
    fail(-32603, error instanceof Error ? error.message : String(error))
  }
}
