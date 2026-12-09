/**
 * 跨平台路径解析、工作区哈希计算与路径穿越防护工具。
 * 保证所有快照内部键统一使用 POSIX 相对路径（`/` 分隔），并杜绝任何写穿工作区根目录的行为。
 */

import { createHash } from 'node:crypto'
import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

/**
 * 获取 AgentRewind 数据根目录。
 * 优先级：显式参数 > 环境变量 AGENTREWIND_HOME > ~/.agentrewind
 */
export function getAgentRewindHome(customHome) {
  if (customHome && typeof customHome === 'string') {
    return resolve(customHome)
  }
  if (process.env.AGENTREWIND_HOME && process.env.AGENTREWIND_HOME.trim()) {
    return resolve(process.env.AGENTREWIND_HOME.trim())
  }
  return join(homedir(), '.agentrewind')
}

/**
 * 规范化工作区根路径（尽量解析真实符号链接路径，避免 macOS /var 与 /private/var 产生不同哈希）。
 */
export function normalizeWorkspacePath(cwd = process.cwd()) {
  const abs = resolve(cwd || process.cwd())
  try {
    if (existsSync(abs)) {
      return realpathSync(abs)
    }
  } catch {
    // 忽略 realpath 权限异常，退回 resolve 路径
  }
  return abs
}

/**
 * 计算工作区的确定性 16 位 SHA-256 哈希标识。
 */
export function getWorkspaceHash(cwd = process.cwd()) {
  const normalized = normalizeWorkspacePath(cwd)
  const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized
  return createHash('sha256').update(key, 'utf8').digest('hex').slice(0, 16)
}

/**
 * 返回指定工作区对应的独立快照仓库目录。
 */
export function getVaultDir(cwd = process.cwd(), homeDir) {
  const home = getAgentRewindHome(homeDir)
  const hash = getWorkspaceHash(cwd)
  return join(home, 'vaults', hash)
}

/**
 * 将任意相对路径转换为规范 POSIX 相对路径（不含前导 `./` 或 `/`）。
 */
export function toPosixRelPath(inputPath) {
  if (typeof inputPath !== 'string') return ''
  let normalized = inputPath.replace(/\\/g, '/').trim()
  while (normalized.startsWith('./')) {
    normalized = normalized.slice(2)
  }
  return normalized
}

/**
 * 严格校验相对路径是否安全，并返回其在工作区内的目标绝对路径。
 * 防护以下攻击面：
 * 1. 空路径、NUL 字节（\0）
 * 2. 绝对路径（POSIX `/`、UNC `//`、Windows 盘符 `C:`）
 * 3. `..` 目录回溯段
 * 4. 已有父目录中的符号链接逃逸工作区根目录
 */
export function validateSafeRelativePath(workspaceRoot, rawRelPath) {
  if (typeof rawRelPath !== 'string' || !rawRelPath.trim()) {
    const err = new Error('Invalid empty file path in snapshot or filter')
    err.code = 'PATH_TRAVERSAL'
    throw err
  }
  if (rawRelPath.includes('\0')) {
    const err = new Error(`Unsafe NUL byte in path: ${JSON.stringify(rawRelPath)}`)
    err.code = 'PATH_TRAVERSAL'
    throw err
  }

  const posix = rawRelPath.replace(/\\/g, '/')
  if (posix.startsWith('/') || /^[A-Za-z]:/.test(posix) || isAbsolute(rawRelPath)) {
    const err = new Error(`Path traversal rejected (absolute path): ${rawRelPath}`)
    err.code = 'PATH_TRAVERSAL'
    throw err
  }

  const segments = posix.split('/')
  const cleanSegments = []
  for (const seg of segments) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') {
      const err = new Error(`Path traversal rejected (".." segment): ${rawRelPath}`)
      err.code = 'PATH_TRAVERSAL'
      throw err
    }
    cleanSegments.push(seg)
  }

  if (cleanSegments.length === 0) {
    const err = new Error(`Invalid workspace root path target: ${rawRelPath}`)
    err.code = 'PATH_TRAVERSAL'
    throw err
  }

  const normalizedRoot = normalizeWorkspacePath(workspaceRoot)
  const targetAbs = resolve(normalizedRoot, ...cleanSegments)
  const relBack = relative(normalizedRoot, targetAbs)

  if (!relBack || relBack === '..' || relBack.startsWith(`..${sep}`) || relBack.startsWith('../') || isAbsolute(relBack)) {
    const err = new Error(`Path traversal rejected (escapes workspace root): ${rawRelPath}`)
    err.code = 'PATH_TRAVERSAL'
    throw err
  }

  // 检查路径链上已存在的任意祖先目录或目标本身是否为逃逸出工作区的符号链接
  let probe = normalizedRoot
  for (const seg of cleanSegments) {
    probe = join(probe, seg)
    if (!existsSync(probe)) break
    try {
      const st = lstatSync(probe)
      if (st.isSymbolicLink()) {
        const err = new Error(`Path traversal rejected (symlink inside target path): ${rawRelPath}`)
        err.code = 'PATH_TRAVERSAL'
        throw err
      }
      const realProbe = realpathSync(probe)
      const relReal = relative(normalizedRoot, realProbe)
      if (relReal === '..' || relReal.startsWith(`..${sep}`) || relReal.startsWith('../') || isAbsolute(relReal)) {
        const err = new Error(`Path traversal rejected (realpath escapes workspace): ${rawRelPath}`)
        err.code = 'PATH_TRAVERSAL'
        throw err
      }
    } catch (error) {
      if (error && error.code === 'PATH_TRAVERSAL') throw error
    }
  }

  return {
    posixPath: cleanSegments.join('/'),
    absPath: targetAbs,
    parentDir: dirname(targetAbs),
  }
}

/**
 * 校验快照 ID 格式，防止构造包含斜杠或回溯字符的恶意 ID。
 */
export function validateSnapshotId(snapshotId) {
  if (typeof snapshotId !== 'string' || !snapshotId.trim()) {
    const err = new Error('Snapshot ID must be a non-empty string')
    err.code = 'INVALID_SNAPSHOT_ID'
    throw err
  }
  const trimmed = snapshotId.trim()
  if (!/^[a-zA-Z0-9._-]+$/.test(trimmed) || trimmed.includes('..')) {
    const err = new Error(`Invalid snapshot ID: ${snapshotId}`)
    err.code = 'INVALID_SNAPSHOT_ID'
    throw err
  }
  return trimmed
}
