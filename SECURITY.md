# Security Policy

## Security Architecture

AgentRewind operates directly on local developer filesystems, so defense-in-depth is built into every layer:

1. **Path Traversal & Symlink Escape Defense (`src/core/paths.js`)**:
   - Every path inside snapshot manifests and every `--only` filter is validated before a single byte is written or deleted.
   - Absolute paths (POSIX `/` and Windows `C:\` / UNC), NUL bytes (`\0`), `..` segments, and symlinks inside target paths are rejected with `PATH_TRAVERSAL`.
   - Workspace scans skip symbolic links (`dirent.isSymbolicLink()`) to prevent circular loops or reading files outside the workspace.
2. **Pre-Restore Safety & Integrity Verification (`src/core/restore.js`, `src/core/vault.js`)**:
   - Every content blob is verified against its expected SHA-256 hash on decompression before mutating the workspace.
   - Non-dry-run restores automatically capture a `pre-restore` safety checkpoint before touching disk, making every restore 100% reversible.
   - All manifests, index files, blobs, and restored files use atomic sibling `.tmp` + `renameSync` writes.
3. **Local-Only Authenticated Web UI (`src/ui/server.js`)**:
   - Binds strictly to `127.0.0.1`.
   - Requires a per-session 256-bit random Bearer token verified via `crypto.timingSafeEqual`.
   - Enforces strict `Origin` header validation to block cross-site browser requests (CSRF/DNS-rebinding mitigation) and locks operations to the launch workspace.
4. **Zero Unauthenticated Routes in DSH (`src/dsh/plugin.js`)**:
   - The native DeepSeek Harness Cordis plugin registers only `tools` and never mounts HTTP endpoints on the DSH host server.
5. **Zero External Runtime Dependencies & No Shell Invocation**:
   - `package.json` contains zero `dependencies`, eliminating transitive supply-chain risk.
   - All subprocesses (optional browser launch) use explicit argument arrays with `shell: false`.

## Reporting a Vulnerability

If you discover a security vulnerability, please **do not open a public GitHub issue** with exploit details. Instead, open a private security advisory on GitHub at [z3377097916-web/agentrewind/security/advisories](https://github.com/z3377097916-web/agentrewind/security/advisories) or contact the maintainer directly.

We aim to acknowledge reports within 48 hours and release a fix promptly.
