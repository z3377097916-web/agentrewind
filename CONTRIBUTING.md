# Contributing to AgentRewind

Thank you for your interest in improving **AgentRewind**!

## Core Engineering Principles

1. **Zero External Runtime Dependencies**: `package.json` must remain free of `dependencies`. Build on Node.js `>=20.0.0` built-in modules (`node:fs`, `node:crypto`, `node:zlib`, `node:http`, `node:path`).
2. **Cross-Platform Parity**: All code and tests must work identically on macOS, Linux, and Windows:
   - Keep `"test": "node --test"` bare (no shell globs).
   - Normalize internal snapshot keys to POSIX `/` paths and validate with `validateSafeRelativePath`.
   - Always pass `shell: false` on any `child_process` invocation.
3. **Never Lose User Data**:
   - Use atomic writes (`.tmp` + `renameSync`) for manifests, indexes, blobs, and restores.
   - Preserve the mandatory `pre-restore` safety checkpoint behavior for all real restores.

## Local Development

```bash
git clone https://github.com/z3377097916-web/agentrewind.git
cd agentrewind

# Run the 5-second zero-key demo
node bin/agentrewind.js demo

# Run the complete automated test suite
npm test

# Syntax check + full test suite
npm run check
```

## Submitting a Pull Request

1. Fork the repository and create a feature branch from `main`.
2. Add or update automated tests under `test/` covering your change.
3. Ensure `npm test` and `node bin/agentrewind.js demo --json` pass cleanly.
4. Update `README.md` / `README.zh-CN.md` if CLI flags, MCP tools, or DSH tool contracts change.
5. Open a Pull Request describing the motivation and verification steps.
