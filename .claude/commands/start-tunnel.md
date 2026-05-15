---
description: Boot the Claude Remote server + Cloudflare tunnel and print the pairing code
allowed-tools: Bash
---

Run the project's start script and report its output verbatim to the user — do not paraphrase, summarize, or add commentary beyond the script's own output:

```bash
bash scripts/start-tunnel.sh
```

The script:
1. Starts `npm run dev:server` in the background (log at `/tmp/claude-remote-server.log`) if port 4000 isn't already bound.
2. Starts `cloudflared tunnel run claude-remote` in the background (log at `/tmp/cloudflared.log`) if no tunnel process is running.
3. Greps the latest `Pairing code: …` line out of the server log.
4. Reads the public hostname from `~/.cloudflared/config.yml`.
5. Prints a summary block: Public URL, local server, pairing code, log paths.

The script is idempotent — running it twice in a row is safe and will just re-print the current state.

If the pairing code line says "none in the log — server likely already paired", the server has a persisted config from a prior pair and won't print a new code. To force a fresh pairing flow, delete `~/.claude-remote/config.json` first (this wipes pairing state but preserves the HMAC secret + VAPID keys on next boot — no, actually it regenerates everything, so the previously-paired phone will need to re-pair).

---
Part of Remote Claude (VS Code edition) — built by [Ishdeep S Sahni](https://www.ishdeepsahni.com).
