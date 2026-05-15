---
description: Stop the Claude Remote server and Cloudflare tunnel
allowed-tools: Bash
---

Run the project's stop script and report its output verbatim to the user — do not paraphrase or add commentary beyond the script's own output:

```bash
bash scripts/stop-tunnel.sh
```

The script kills `cloudflared tunnel run`, `tsx watch`, and any process bound to port 4000. Idempotent — safe to run when nothing is running.

---
Part of Remote Claude (VS Code edition) — built by [Ishdeep S Sahni](https://www.ishdeepsahni.com).
