<div align="center">

<img src="docs/assets/banner.svg" alt="AgentRewind — 面向 AI 编程智能体的零依赖内容寻址时间机器" width="100%" />

<br />

[English](README.md) | **简体中文**

<br />

[![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Linux%20%7C%20Windows-64748B)](.github/workflows/ci.yml)
[![CI](https://github.com/z3377097916-web/agentrewind/actions/workflows/ci.yml/badge.svg)](https://github.com/z3377097916-web/agentrewind/actions/workflows/ci.yml)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20.0.0-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Zero Dependencies](https://img.shields.io/badge/runtime%20dependencies-0-22D3EE)](package.json)
[![No Git Required](https://img.shields.io/badge/git%20required-no-34D399)](docs/ARCHITECTURE.md)
[![MCP Compatible](https://img.shields.io/badge/MCP-2025--03--26-A78BFA)](docs/ARCHITECTURE.md)
[![DSH Plugin](https://img.shields.io/badge/DSH-Native%20Plugin-F472B6)](docs/DSH_PLUGIN.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-34D399)](LICENSE)

<p>
  <strong>毫秒级撤销失控 AI 编程修改 —— 无需 Git，也绝不误伤你自己的未提交代码。</strong><br />
  零外部运行依赖的 <strong>SHA-256 内容寻址去重快照仓库</strong>，内置 <strong>纯 JS Unified Diff 引擎</strong>、<strong>手术级单文件回滚</strong>、<strong>自动 <code>pre-restore</code> 安全检查点</strong>、<strong><code>DELETION_SURGE</code> 异常批量删除告警</strong>、<strong>标准 MCP Server</strong>、<strong>原生 DeepSeek Harness (DSH) 插件</strong>与 <strong>本地可视化时间旅行控制台</strong>。
</p>

</div>

---

## 为什么需要 AgentRewind？

如今我们高频使用 `Claude Code`、`Codex CLI`、`Gemini CLI`、`DeepSeek Harness (DSH)`、`Cursor`、`Kimi`、`Grok` 进行多文件重构，但一旦模型理解跑偏，几秒钟内就可能删掉关键模块或改坏鉴权逻辑。

单纯依赖 Git 作为安全网存在明显盲区：
- **非 Git 目录毫无防护**：临时原型文件夹、脚本目录、配置文件夹根本没有 `.git`，无法回退。
- **未提交工作区容易误伤**：`git reset --hard` / `git clean -fd` 会把**你自己**尚未提交的宝贵修改一并清空。
- **频繁快照污染 `.git` 历史**：为 AI 每次尝试打临时 commit 会弄脏分支、触发钩子并增加 PR 清理成本。
- **静默批量删文件难察觉**：AI 误删半个目录往往要等到测试崩盘才发现。

**AgentRewind 用单个零依赖包彻底解决上述痛点**，同时提供三种形态：
1. **标准 MCP Server**：即插即用接入 `Claude Code`、`Codex`、`Gemini CLI`、`Cursor`、`Antigravity`、`Windsurf`、`Cline`
2. **DeepSeek Harness (`dsh`) 原生 Cordis 插件**：一条 `dsh plugin add` 注入 6 个原生 `rewind_*` 工具
3. **跨平台独立 CLI 与安全本地 Web 控制台**（`agentrewind`）

### 核心能力对比

| 能力维度 | 原生 `git stash / reset` | IDE 本地历史 | **AgentRewind** |
| :--- | :---: | :---: | :---: |
| **支持非 Git 目录** | ❌ | ⚠️ 绑定特定 IDE | ✅ **100% 脱离 Git 运行** |
| **零污染 `.git` 提交历史** | ❌ | ✅ | ✅ **独立 SHA-256 快照仓库** |
| **SHA-256 + Gzip 内容去重** | ✅ | ❌ | ✅ **跨百次快照相同文件仅存 1 份** |
| **纯 JS Unified Diff（零 git 命令）** | ❌ | ⚠️ 封闭格式 | ✅ **Myers 算法 + 二进制友好** |
| **手术级 `--only` 精准恢复** | ⚠️ 手工 checkout | ⚠️ 仅单文件 | ✅ **支持单文件 / 目录前缀 / Glob** |
| **回滚前自动生成 `pre-restore` 安全点** | ❌ | ❌ | ✅ **连回滚操作本身也 100% 可撤销** |
| **实时 `DELETION_SURGE` 批量删除告警** | ❌ | ❌ | ✅ **自动识别异常大规模删除** |
| **标准 MCP Server + 原生 DSH 插件** | ❌ | ❌ | ✅ **6 个原生 `rewind_*` 工具** |
| **第三方运行依赖** | 依赖 Git | 重型 IDE | ✅ **0 运行依赖** |

---

## 30 秒快速上手

### 1. 克隆并体验 5 秒零密钥非 Git 完整演示

无需任何 API Key、无需初始化 Git，一条命令完整演练全链路（非 Git 目录建初始快照 → 模拟失控 AI 删 3 个文件并破坏鉴权 → 触发 `DELETION_SURGE` 告警 → 纯 JS Unified Diff → 手术级恢复 `src/auth.js` 同时保留人类笔记 → 全工作区回滚并验证二进制资源完好）：

```bash
git clone https://github.com/z3377097916-web/agentrewind.git
cd agentrewind
node bin/agentrewind.js demo
```

可选全局链接命令（零运行依赖，无需 `npm install`）：

```bash
npm link
agentrewind --version
```

### 2. 接入任意 MCP 客户端（Codex / Claude Code / Gemini CLI / Cursor / Antigravity）

在宿主 MCP 配置中添加：

```json
{
  "mcpServers": {
    "agentrewind": {
      "command": "node",
      "args": ["/path/to/agentrewind/bin/agentrewind.js", "serve"]
    }
  }
}
```

`agentrewind serve` 自动识别并镜像 **NDJSON** 与 **`Content-Length`** 两种 stdio 帧格式。

### 3. 安装为 DeepSeek Harness (`dsh`) 原生插件

```bash
dsh plugin --profile web add github:z3377097916-web/agentrewind
```

重启 DSH 后即可原生使用 6 个 `rewind_*` 工具，且遵循安全规范**绝不在 DSH 内挂载任何无鉴权 HTTP 路由**。详见 [docs/DSH_PLUGIN.md](docs/DSH_PLUGIN.md)。

---

## 终端演示预览

<div align="center">
  <img src="docs/assets/terminal-demo.svg" alt="AgentRewind 终端演示" width="96%" />
</div>

### 常用 CLI 指令

```bash
# 1. 在让 AI 重构前毫秒级拍摄去重快照
agentrewind checkpoint "before-auth-refactor"

# 2. 查看相对最近快照的实时变更与 DELETION_SURGE 告警
agentrewind status

# 3. 查看纯 JS 彩色 Unified Diff（快照对比实时磁盘，或两个快照互比）
agentrewind diff latest
agentrewind diff snap_20261209_... --file src/auth.js

# 4. Dry-Run 演练回滚影响范围（不修改任何文件）
agentrewind restore snap_20261209_... --dry-run

# 5. 手术级仅恢复单个文件或目录（保留你的其他手改文件！）
agentrewind restore snap_20261209_... --only src/auth.js

# 6. 全工作区时间旅行恢复（触碰磁盘前自动创建 pre-restore 安全点！）
agentrewind restore snap_20261209_...

# 7. 启动安全本地可视化时间旅行控制台（127.0.0.1 + 256-bit Bearer + SSE）
agentrewind ui

# 8. 保留最近 20 个快照并回收孤立 gzip 块释放磁盘空间
agentrewind gc --keep 20
```

---

## 系统架构

<div align="center">
  <img src="docs/assets/architecture.svg" alt="AgentRewind 架构图" width="100%" />
</div>

完整架构说明请参阅 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

---

## 6 个标准 MCP / DSH 工具一览

| 工具名 | 参数 | 功能说明 |
| :--- | :--- | :--- |
| `rewind_checkpoint` | `label?`, `cwd?` | 拍摄 SHA-256 去重快照，计算增量并检测 `DELETION_SURGE` 批量删除告警 |
| `rewind_list` | `limit?`, `cwd?` | 列出快照时间线、变更统计、`pre-restore` 标记与仓库去重节省率 |
| `rewind_diff` | `from_id`, `to_id?`, `file?`, `cwd?` | 生成任意两快照间或快照与实时磁盘间的纯 JS Unified Diff |
| `rewind_restore` | `snapshot_id`, `only?`, `dry_run?`, `delete_extra?`, `cwd?` | 全工作区或手术级精准回滚，自动先建 `pre-restore` 安全点并校验路径穿越 |
| `rewind_status` | `cwd?` | 查看当前工作区相对最近快照的新增/修改/删除文件及实时异常删除告警 |
| `rewind_gc` | `keep_last?`, `dry_run?`, `cwd?` | 裁剪过旧快照并清理未引用 gzip 内容块，精确汇报回收字节数 |

---

## 可视化时间旅行 Web 控制台（`agentrewind ui`）

在工作区运行 `agentrewind ui` 即可启动零依赖本地时间旅行面板：
- **严格仅监听 `127.0.0.1`**，每次启动生成 256-bit 随机 Bearer Token（`timingSafeEqual` 常量时间比对）
- **严格 `Origin` 头校验 + CSP 策略**，全面拦截第三方网页跨站调用（CSRF）
- **SSE 实时推送**，自动刷新快照时间线、去重统计与红色 `DELETION_SURGE` 告警横幅
- **彩色 Unified Diff 审阅器**，支持一键 **Dry-Run**、**整快照回滚** 与单文件 **Restore File** 手术级恢复

---

## 安全保障与测试

- **零外部运行依赖**：`package.json` 无任何 `dependencies`，消除供应链隐患。
- **路径穿越与符号链接防火墙**：在写入或删除任何字节前拦截 `..`、绝对路径、盘符路径、NUL 字节与逃逸符号链接。
- **原子写入与 SHA-256 读时校验**：所有清单、索引、内容块与恢复文件均通过 `.tmp` + `renameSync` 原子落盘，回滚前校验全部内容块哈希。
- **跨平台自动化测试**：在 macOS / Linux / Windows 上直接运行 `npm test`（`node --test`）。

更多文档：[SECURITY.md](SECURITY.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [examples/workflow.md](examples/workflow.md) · [CHANGELOG.md](CHANGELOG.md)

## 开源协议

MIT © [z3377097916-web](https://github.com/z3377097916-web)
