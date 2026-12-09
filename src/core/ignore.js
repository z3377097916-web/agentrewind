/**
 * 零外部依赖的忽略规则匹配引擎。
 * 默认屏蔽高频噪音/敏感元数据目录（.git、node_modules、dist、.venv、__pycache__、.DS_Store、.agentrewind 等），
 * 同时解析并尊重工作区中的 `.gitignore` 与 `.agentrewindignore` 规则（支持通配符、目录规则、否定规则 `!`）。
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { toPosixRelPath } from './paths.js'

export const DEFAULT_IGNORE_NAMES = Object.freeze([
  '.git',
  'node_modules',
  '.DS_Store',
  'dist',
  '.venv',
  '__pycache__',
  '.agentrewind',
  'Thumbs.db',
])

/**
 * 将单条 gitignore 风格模式编译为正则规则对象。
 */
export function compileIgnoreRule(rawLine, basePrefix = '') {
  if (typeof rawLine !== 'string') return null
  const trimmed = rawLine.replace(/\r$/, '')
  if (!trimmed.trim()) return null
  if (trimmed.startsWith('#')) return null

  let line = trimmed.trim()
  let negated = false
  if (line.startsWith('!')) {
    negated = true
    line = line.slice(1)
  } else if (line.startsWith('\\#') || line.startsWith('\\!')) {
    line = line.slice(1)
  }

  if (!line) return null

  let dirOnly = false
  if (line.endsWith('/')) {
    dirOnly = true
    line = line.replace(/\/+$/, '')
  }
  if (!line) return null

  const anchored = line.startsWith('/') || line.includes('/')
  if (line.startsWith('/')) {
    line = line.slice(1)
  }

  const regexBody = globToRegexSource(line)
  const prefixEscaped = basePrefix ? `${escapeRegex(basePrefix)}/` : ''

  let regex
  if (anchored) {
    // 锚定到所在目录根部，并匹配该路径本身或其下所有子文件
    regex = new RegExp(`^${prefixEscaped}${regexBody}(?:/.*)?$`)
  } else {
    // 任意层级匹配该文件名/目录名或其下所有子文件
    regex = new RegExp(`^${prefixEscaped}(?:.*/)?${regexBody}(?:/.*)?$`)
  }

  return {
    raw: rawLine,
    negated,
    dirOnly,
    anchored,
    basePrefix,
    regex,
  }
}

function escapeRegex(str) {
  return str.replace(/[.+^${}()|[\]\\]/g, '\\$&')
}

function globToRegexSource(pattern) {
  let out = ''
  let i = 0
  while (i < pattern.length) {
    const ch = pattern[i]
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        if (pattern[i + 2] === '/') {
          out += '(?:.*/)?'
          i += 3
        } else {
          out += '.*'
          i += 2
        }
      } else {
        out += '[^/]*'
        i += 1
      }
      continue
    }
    if (ch === '?') {
      out += '[^/]'
      i += 1
      continue
    }
    if (ch === '[') {
      const close = pattern.indexOf(']', i + 1)
      if (close > i + 1) {
        let cls = pattern.slice(i + 1, close)
        if (cls.startsWith('!')) cls = `^${cls.slice(1)}`
        out += `[${cls}]`
        i = close + 1
        continue
      }
    }
    out += escapeRegex(ch)
    i += 1
  }
  return out
}

/**
 * 从忽略文件文本解析全部有效规则。
 */
export function parseIgnoreContent(content, basePrefix = '') {
  const rules = []
  if (typeof content !== 'string' || !content) return rules
  for (const line of content.split('\n')) {
    const rule = compileIgnoreRule(line, basePrefix)
    if (rule) rules.push(rule)
  }
  return rules
}

/**
 * 为指定工作区创建忽略匹配器。
 */
export function createIgnoreMatcher(workspaceRoot, extraPatterns = []) {
  const defaultSet = new Set(DEFAULT_IGNORE_NAMES)
  const rules = []

  // 读取根目录 .gitignore 与 .agentrewindignore
  for (const ignoreFile of ['.gitignore', '.agentrewindignore']) {
    const fullPath = join(workspaceRoot, ignoreFile)
    if (existsSync(fullPath)) {
      try {
        const content = readFileSync(fullPath, 'utf8')
        rules.push(...parseIgnoreContent(content, ''))
      } catch {
        // 无法读取时降级跳过
      }
    }
  }

  if (Array.isArray(extraPatterns)) {
    for (const pat of extraPatterns) {
      const rule = compileIgnoreRule(pat, '')
      if (rule) rules.push(rule)
    }
  }

  /**
   * 扫描子目录时允许按需加载子目录的 .gitignore。
   */
  const addSubdirIgnoreFile = (dirAbsPath, relDirPosix) => {
    const subGitignore = join(dirAbsPath, '.gitignore')
    if (!existsSync(subGitignore)) return
    try {
      const content = readFileSync(subGitignore, 'utf8')
      rules.push(...parseIgnoreContent(content, relDirPosix))
    } catch {
      // 忽略异常
    }
  }

  const isIgnored = (relPath, isDirectory = false) => {
    const posix = toPosixRelPath(relPath)
    if (!posix) return false

    // 默认硬忽略列表（目录段或文件名命中即跳过）
    const parts = posix.split('/')
    for (const part of parts) {
      if (defaultSet.has(part)) return true
    }

    let ignored = false
    for (const rule of rules) {
      if (rule.dirOnly && !isDirectory) {
        // 目录专用规则对目录内部文件也生效：检查祖先目录前缀
        const ancestors = []
        for (let i = 1; i < parts.length; i += 1) {
          ancestors.push(parts.slice(0, i).join('/'))
        }
        const ancestorHit = ancestors.some((anc) => rule.regex.test(anc))
        if (ancestorHit) {
          ignored = !rule.negated
        }
        continue
      }

      if (rule.regex.test(posix)) {
        ignored = !rule.negated
      }
    }
    return ignored
  }

  return {
    isIgnored,
    addSubdirIgnoreFile,
    rules,
  }
}

/**
 * 匹配 `--only` 过滤条件（支持精确文件路径、目录前缀、glob 通配符如 `src/*.js` 或 `src/**`）。
 */
export function compilePathFilter(patterns) {
  if (!patterns || (Array.isArray(patterns) && patterns.length === 0)) {
    return () => true
  }
  const list = Array.isArray(patterns) ? patterns : [patterns]
  const matchers = list
    .map((p) => toPosixRelPath(String(p || '')).replace(/\/+$/, ''))
    .filter(Boolean)
    .map((pat) => {
      const hasGlob = /[*?[]/.test(pat)
      if (!hasGlob) {
        return (posixPath) => posixPath === pat || posixPath.startsWith(`${pat}/`)
      }
      const rx = new RegExp(`^${globToRegexSource(pat)}(?:/.*)?$`)
      return (posixPath) => rx.test(posixPath)
    })

  if (matchers.length === 0) return () => true
  return (posixPath) => matchers.some((fn) => fn(posixPath))
}
