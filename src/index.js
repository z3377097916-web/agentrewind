/**
 * AgentRewind 主入口模块：导出全部编程接口、MCP 服务器、DSH 插件与本地 Web 控制台。
 */

export { AgentRewindEngine, runDemo } from './core/engine.js'
export { SnapshotVault, computeDeltaAndAlerts, isBinaryBuffer, sha256Hex, DEFAULT_DELETION_SURGE } from './core/vault.js'
export { diffStates, formatUnifiedDiff, computeLineEdits, colorizeUnifiedDiff } from './core/diff.js'
export { restoreSnapshot } from './core/restore.js'
export { runGc } from './core/gc.js'
export { createIgnoreMatcher, compilePathFilter, DEFAULT_IGNORE_NAMES } from './core/ignore.js'
export {
  getAgentRewindHome,
  getVaultDir,
  getWorkspaceHash,
  normalizeWorkspacePath,
  toPosixRelPath,
  validateSafeRelativePath,
  validateSnapshotId,
} from './core/paths.js'
export { startMcpServer, SERVER_INFO } from './mcp/server.js'
export { MCP_TOOLS, executeMcpTool } from './mcp/tools.js'
export { StdioJsonRpcTransport, MCP_PROTOCOL_VERSION } from './mcp/protocol.js'
export { startTimeTravelUi } from './ui/server.js'
export { runCli } from './cli/main.js'
export * as dshPlugin from './dsh/plugin.js'
