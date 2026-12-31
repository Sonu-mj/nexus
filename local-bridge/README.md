# NEXUS Local Companion Bridge (optional, Rs 0)

Zero-dependency Node 22+ daemon. Outbound only.

1. Copy `bridge.config.example.json` to `bridge.config.json`; set
   `roots` to your project directories and `scripts` to exact argv
   commands you allow (no shell, no metacharacters).
2. Pair once: `NEXUS_ADMIN_TOKEN=... node bridge.mjs pair`
   (token file `bridge.token.json`, chmod 600, gitignored; server
   stores only its hash; revoke from Devices like the extension).
3. Run: `node bridge.mjs`

Tools: fs_read, fs_list, fs_write, git_status, git_diff, run_script,
clipboard_write (if enabled). Writes/runs/clipboard need an
action-bound NEXUS approval (exact diff/command preview) verified
locally by hash before anything executes. Secret-like filenames and
paths outside configured roots (including symlink escapes) are
refused. WebSocket to NEXUS_BRAIN is a wake-up signal only; job
claim/result use the lease/idempotent HTTP device protocol.
