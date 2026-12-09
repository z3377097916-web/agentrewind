/**
 * 纯 JavaScript 统一差异（Unified Diff）引擎（零 Git 依赖）。
 * 基于 Myers O(ND) 最短编辑脚本算法（配合首尾公共行裁剪与超大差异回退保护），
 * 可在任意两个快照之间或快照与实时磁盘之间生成标准 Unified Diff，优雅处理二进制文件。
 */

import { compilePathFilter } from './ignore.js'
import { isBinaryBuffer } from './vault.js'

const MAX_MYERS_D = 2500

/**
 * 将文本切分为行数组（保留换行信息以便准确处理末尾无换行文件）。
 */
export function splitLines(text) {
  if (!text) return []
  const normalized = text.replace(/\r\n/g, '\n')
  const parts = normalized.split('\n')
  if (parts.length > 0 && parts[parts.length - 1] === '') {
    parts.pop()
  }
  return parts
}

/**
 * 计算两段行数组的最短编辑操作列表：[{ type: 'equal' | 'delete' | 'insert', line }]。
 */
export function computeLineEdits(oldLines, newLines) {
  const n0 = oldLines.length
  const m0 = newLines.length

  // 快速裁剪完全相同的公共前缀和公共后缀
  let prefix = 0
  while (prefix < n0 && prefix < m0 && oldLines[prefix] === newLines[prefix]) {
    prefix += 1
  }

  let suffix = 0
  while (
    suffix < n0 - prefix &&
    suffix < m0 - prefix &&
    oldLines[n0 - 1 - suffix] === newLines[m0 - 1 - suffix]
  ) {
    suffix += 1
  }

  const head = []
  for (let i = 0; i < prefix; i += 1) {
    head.push({ type: 'equal', line: oldLines[i] })
  }

  const tail = []
  for (let i = n0 - suffix; i < n0; i += 1) {
    tail.push({ type: 'equal', line: oldLines[i] })
  }

  const a = oldLines.slice(prefix, n0 - suffix)
  const b = newLines.slice(prefix, m0 - suffix)

  let middle
  if (a.length === 0) {
    middle = b.map((line) => ({ type: 'insert', line }))
  } else if (b.length === 0) {
    middle = a.map((line) => ({ type: 'delete', line }))
  } else {
    middle = myersDiff(a, b)
  }

  return [...head, ...middle, ...tail]
}

/**
 * 标准 Myers O(ND) 算法实现，超过阈值时退化为块替换以保证线性时间与内存上限。
 */
function myersDiff(a, b) {
  const n = a.length
  const m = b.length
  const maxD = Math.min(n + m, MAX_MYERS_D)
  const offset = maxD
  let v = new Int32Array(2 * maxD + 1)
  const trace = []

  let foundD = -1
  for (let d = 0; d <= maxD; d += 1) {
    trace.push(new Int32Array(v))
    for (let k = -d; k <= d; k += 2) {
      let x
      if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
        x = v[offset + k + 1]
      } else {
        x = v[offset + k - 1] + 1
      }
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) {
        x += 1
        y += 1
      }
      v[offset + k] = x
      if (x >= n && y >= m) {
        foundD = d
        break
      }
    }
    if (foundD >= 0) break
  }

  if (foundD < 0) {
    // 极大文件整块差异降级保护：安全输出全删+全增
    return [
      ...a.map((line) => ({ type: 'delete', line })),
      ...b.map((line) => ({ type: 'insert', line })),
    ]
  }

  // 回溯构造最短编辑脚本
  const edits = []
  let x = n
  let y = m
  for (let d = foundD; d > 0; d -= 1) {
    const prevV = trace[d]
    const k = x - y
    let prevK
    if (k === -d || (k !== d && prevV[offset + k - 1] < prevV[offset + k + 1])) {
      prevK = k + 1
    } else {
      prevK = k - 1
    }
    const prevX = prevV[offset + prevK]
    const prevY = prevX - prevK

    while (x > prevX && y > prevY) {
      edits.push({ type: 'equal', line: a[x - 1] })
      x -= 1
      y -= 1
    }
    if (x === prevX) {
      edits.push({ type: 'insert', line: b[y - 1] })
      y -= 1
    } else {
      edits.push({ type: 'delete', line: a[x - 1] })
      x -= 1
    }
  }

  while (x > 0 && y > 0) {
    edits.push({ type: 'equal', line: a[x - 1] })
    x -= 1
    y -= 1
  }

  edits.reverse()
  return edits
}

/**
 * 为单个文本文件生成标准 Unified Diff 字符串与增删行统计。
 */
export function formatUnifiedDiff(oldPath, newPath, oldText, newText, { contextLines = 3 } = {}) {
  const oldLines = oldText === null ? [] : splitLines(oldText)
  const newLines = newText === null ? [] : splitLines(newText)
  const edits = computeLineEdits(oldLines, newLines)

  // 标注每条编辑在旧/新文件中的 1-based 行号
  let oldNum = 1
  let newNum = 1
  const annotated = edits.map((e) => {
    const item = { ...e, oldLine: oldNum, newLine: newNum }
    if (e.type === 'equal') {
      oldNum += 1
      newNum += 1
    } else if (e.type === 'delete') {
      oldNum += 1
    } else if (e.type === 'insert') {
      newNum += 1
    }
    return item
  })

  // 找出所有非 equal 索引，并按 contextLines 聚合为连续 hunk
  const changeIndices = []
  let insertions = 0
  let deletions = 0
  for (let i = 0; i < annotated.length; i += 1) {
    const t = annotated[i].type
    if (t !== 'equal') {
      changeIndices.push(i)
      if (t === 'insert') insertions += 1
      if (t === 'delete') deletions += 1
    }
  }

  if (changeIndices.length === 0) {
    return { unified: '', insertions: 0, deletions: 0, hunks: 0 }
  }

  const ctx = Math.max(0, Number.isInteger(contextLines) ? contextLines : 3)
  const ranges = []
  let start = Math.max(0, changeIndices[0] - ctx)
  let end = Math.min(annotated.length - 1, changeIndices[0] + ctx)

  for (let i = 1; i < changeIndices.length; i += 1) {
    const nextStart = Math.max(0, changeIndices[i] - ctx)
    const nextEnd = Math.min(annotated.length - 1, changeIndices[i] + ctx)
    if (nextStart <= end + 1) {
      end = Math.max(end, nextEnd)
    } else {
      ranges.push([start, end])
      start = nextStart
      end = nextEnd
    }
  }
  ranges.push([start, end])

  const out = [
    `--- ${oldPath}`,
    `+++ ${newPath}`,
  ]

  for (const [rStart, rEnd] of ranges) {
    const slice = annotated.slice(rStart, rEnd + 1)
    let oldCount = 0
    let newCount = 0
    for (const item of slice) {
      if (item.type !== 'insert') oldCount += 1
      if (item.type !== 'delete') newCount += 1
    }

    const oldStart = oldCount === 0 ? Math.max(0, slice[0].oldLine - 1) : slice[0].oldLine
    const newStart = newCount === 0 ? Math.max(0, slice[0].newLine - 1) : slice[0].newLine
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`)

    for (const item of slice) {
      if (item.type === 'equal') out.push(` ${item.line}`)
      else if (item.type === 'delete') out.push(`-${item.line}`)
      else out.push(`+${item.line}`)
    }
  }

  return {
    unified: `${out.join('\n')}\n`,
    insertions,
    deletions,
    hunks: ranges.length,
  }
}

/**
 * 对比两份文件状态映射（快照 vs 快照，或快照 vs 实时工作区）。
 */
export function diffStates(fromFiles, toFiles, options = {}) {
  const {
    readFromBuf,
    readToBuf,
    file = null,
    contextLines = 3,
    fromLabel = 'from',
    toLabel = 'to',
  } = options

  const matchesFilter = compilePathFilter(file)
  const allPaths = new Set([...Object.keys(fromFiles || {}), ...Object.keys(toFiles || {})])
  const sortedPaths = [...allPaths].filter((p) => matchesFilter(p)).sort()

  const files = []
  let added = 0
  let modified = 0
  let deleted = 0
  let totalInsertions = 0
  let totalDeletions = 0
  const unifiedChunks = []

  for (const relPath of sortedPaths) {
    const oldEntry = fromFiles ? fromFiles[relPath] : undefined
    const newEntry = toFiles ? toFiles[relPath] : undefined

    if (oldEntry && newEntry && oldEntry.sha256 === newEntry.sha256) {
      continue
    }

    let status
    if (!oldEntry && newEntry) {
      status = 'added'
      added += 1
    } else if (oldEntry && !newEntry) {
      status = 'deleted'
      deleted += 1
    } else {
      status = 'modified'
      modified += 1
    }

    const oldBuf = oldEntry ? readFromBuf(relPath, oldEntry) : null
    const newBuf = newEntry ? readToBuf(relPath, newEntry) : null
    const binary = Boolean(
      (oldEntry && oldEntry.binary) ||
      (newEntry && newEntry.binary) ||
      (oldBuf && isBinaryBuffer(oldBuf)) ||
      (newBuf && isBinaryBuffer(newBuf)),
    )

    if (binary) {
      const oldDisp = oldEntry ? `a/${relPath}` : '/dev/null'
      const newDisp = newEntry ? `b/${relPath}` : '/dev/null'
      const oldSize = oldBuf ? oldBuf.length : (oldEntry ? oldEntry.size : 0)
      const newSize = newBuf ? newBuf.length : (newEntry ? newEntry.size : 0)
      const unified =
        `diff --agentrewind a/${relPath} b/${relPath}\n` +
        `Binary files ${oldDisp} (${oldSize} bytes) and ${newDisp} (${newSize} bytes) differ\n`

      files.push({
        path: relPath,
        status,
        binary: true,
        oldSize,
        newSize,
        insertions: 0,
        deletions: 0,
        unified,
      })
      unifiedChunks.push(unified)
      continue
    }

    const oldPath = oldEntry ? `a/${relPath}` : '/dev/null'
    const newPath = newEntry ? `b/${relPath}` : '/dev/null'
    const oldText = oldBuf ? oldBuf.toString('utf8') : null
    const newText = newBuf ? newBuf.toString('utf8') : null
    const diffRes = formatUnifiedDiff(oldPath, newPath, oldText, newText, { contextLines })
    const header = `diff --agentrewind a/${relPath} b/${relPath}\n`
    const fullUnified = diffRes.unified
      ? `${header}${diffRes.unified}`
      : `${header}--- ${oldPath}\n+++ ${newPath}\n`

    totalInsertions += diffRes.insertions
    totalDeletions += diffRes.deletions

    files.push({
      path: relPath,
      status,
      binary: false,
      insertions: diffRes.insertions,
      deletions: diffRes.deletions,
      unified: fullUnified,
    })
    unifiedChunks.push(fullUnified)
  }

  return {
    from: fromLabel,
    to: toLabel,
    filter: file || null,
    summary: {
      filesChanged: files.length,
      added,
      modified,
      deleted,
      insertions: totalInsertions,
      deletions: totalDeletions,
    },
    files,
    unified: unifiedChunks.join('\n'),
  }
}

/**
 * 为终端渲染带 ANSI 颜色的 Unified Diff。
 */
export function colorizeUnifiedDiff(unifiedText, enabled = true) {
  if (!enabled || !unifiedText) return unifiedText || ''
  return unifiedText
    .split('\n')
    .map((line) => {
      if (line.startsWith('diff --agentrewind') || line.startsWith('--- ') || line.startsWith('+++ ')) {
        return `\x1b[1m${line}\x1b[0m`
      }
      if (line.startsWith('@@ ')) {
        return `\x1b[36m${line}\x1b[0m`
      }
      if (line.startsWith('+')) {
        return `\x1b[32m${line}\x1b[0m`
      }
      if (line.startsWith('-')) {
        return `\x1b[31m${line}\x1b[0m`
      }
      if (line.startsWith('Binary files ')) {
        return `\x1b[33m${line}\x1b[0m`
      }
      return line
    })
    .join('\n')
}
