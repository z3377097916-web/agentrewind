# Practical AgentRewind Workflows

## 1. Protecting a Non-Git Prototype Folder Before an AI Refactor

You have a brand-new folder without `.git` and want Claude Code, Codex, or Gemini CLI to restructure it safely:

```bash
# 1. Capture a baseline snapshot in milliseconds
agentrewind checkpoint "before-api-refactor"

# 2. Let your AI agent edit files freely...

# 3. Inspect live drift & verify there is no unexpected DELETION_SURGE
agentrewind status
agentrewind diff latest

# 4. Oops — the AI broke src/auth.js while making great edits to src/ui.js!
#    Surgically rewind ONLY src/auth.js (automatically saves a pre-restore checkpoint first):
agentrewind restore snap_20261209_... --only src/auth.js

# 5. Or preview a full rollback first with --dry-run:
agentrewind restore snap_20261209_... --dry-run
agentrewind restore snap_20261209_...
```

---

## 2. Prompting Your AI Agent via MCP or Native DSH Tools

Once connected via MCP (`agentrewind serve`) or DSH plugin (`dsh plugin add github:z3377097916-web/agentrewind`), simply instruct your agent:

> *"Before refactoring `src/payments/`, call `rewind_checkpoint` with label `pre-payments-migration`. After finishing, run `rewind_status` and `rewind_diff` to verify no unrelated files were deleted. If tests fail, use `rewind_restore` with `only="src/payments/"` to roll back cleanly."*

### Standard MCP Client Config (`Claude Code`, `Codex`, `Gemini CLI`, `Cursor`, `Antigravity`)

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

Or if linked globally (`npm link`):

```json
{
  "mcpServers": {
    "agentrewind": {
      "command": "agentrewind",
      "args": ["serve"]
    }
  }
}
```

---

## 3. Visual Time-Travel Inspection & One-Click Surgical Restore

```bash
agentrewind ui --cwd /path/to/your/workspace
```

Open the authenticated `http://127.0.0.1:4328/?token=...` link printed in your terminal to:
- Browse every checkpoint and automatic `pre-restore` safety point on the left timeline
- Spot red **`DELETION_SURGE`** alerts immediately
- Inspect colorized line-by-line Unified Diffs on the right
- Click **Dry-Run Restore**, **Restore Snapshot**, or **Restore File** on any individual file

---

## 4. Reclaiming Disk Space Periodically

```bash
# Preview how many old snapshots & orphaned blobs can be reclaimed
agentrewind gc --keep 20 --dry-run

# Execute garbage collection
agentrewind gc --keep 20
```
