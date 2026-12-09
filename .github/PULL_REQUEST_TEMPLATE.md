## Summary

Describe the change and why it improves AgentRewind.

## Checklist

- [ ] Keeps **zero runtime dependencies** (`package.json` has no `dependencies`)
- [ ] All subprocess calls use explicit argument arrays (`shell: false`)
- [ ] Preserves path-traversal defenses and automatic `pre-restore` safety checkpoints
- [ ] Added or updated automated tests in `test/`
- [ ] `npm test` and `node bin/agentrewind.js demo --json` pass cleanly
- [ ] Updated `README.md` / `README.zh-CN.md` if user-facing behavior changed
