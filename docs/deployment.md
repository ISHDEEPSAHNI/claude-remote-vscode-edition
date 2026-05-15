# Claude Remote — Deployment

End-to-end setup: Cloudflare Tunnel + auto-start at boot + Mac sleep prevention. Target: a Mac you own, ~30 min wall-clock.

---

## Prereqs

- macOS 14+ (Sonoma) or later
- Node.js 20+ (`node --version`)
- `claude` CLI v2.1.92+ (`claude --version` — installed by Claude Code's VS Code extension or `npm i -g @anthropic-ai/claude-code`)
- A domain you control (or a subdomain you can add records to)
- Cloudflare account, free tier is enough
- Homebrew for installing `cloudflared`

```bash
# Verify
node --version    # v20.x or later
claude --version  # 2.1.92 or later
brew --version
```

---

## §1 — Cloudflare Tunnel setup

### 1.1 Install cloudflared

```bash
brew install cloudflared
cloudflared --version
```

### 1.2 Authenticate to Cloudflare

```bash
cloudflared tunnel login
# Opens a browser. Select the zone you want to use (your domain).
# A cert.pem is saved to ~/.cloudflared/cert.pem.
```

### 1.3 Create a named tunnel

```bash
cloudflared tunnel create claude-remote
# Outputs: Created tunnel claude-remote with id <TUNNEL_ID>
# A <TUNNEL_ID>.json credentials file is saved to ~/.cloudflared/
```

### 1.4 Add a DNS record

```bash
cloudflared tunnel route dns claude-remote claude-remote.yourdomain.com
# Adds a CNAME from claude-remote.yourdomain.com → <TUNNEL_ID>.cfargotunnel.com
```

### 1.5 Write the tunnel config

Copy the template and fill in placeholders:

```bash
mkdir -p ~/.cloudflared
cp infra/tunnel/cloudflared.yml.template ~/.cloudflared/config.yml
# Then edit ~/.cloudflared/config.yml — replace <TUNNEL_ID>, <USER>, <HOSTNAME>
```

### 1.6 Test the tunnel manually

```bash
# In one terminal, start the server (next section) on port 4000.
# In another terminal:
cloudflared tunnel --config ~/.cloudflared/config.yml run

# In a third terminal — verify from outside:
curl -I https://claude-remote.yourdomain.com/api/health
# Expect: HTTP/2 200 + cf-ray header.
```

---

## §2 — Server install + first-run setup

### 2.1 Clone + build

```bash
cd /Users/<USER>/Desktop/CLAUDE\ REMOTE   # or wherever you cloned to
npm install
npm run build --workspace=@claude-remote/server
```

### 2.2 First run

```bash
NODE_ENV=development npm run dev:server
# Starts on 127.0.0.1:4000. Watch for "REST API listening" + "WS gateway listening".
```

### 2.3 First-run setup via cURL (or via the PWA)

Once the server is running but no `~/.claude-remote/config.json` exists, hit:

```bash
curl -X POST http://127.0.0.1:4000/api/auth/setup-pin \
  -H "Content-Type: application/json" \
  -d '{"pin": "1234", "tunnel_url": "https://claude-remote.yourdomain.com"}'
```

This writes `~/.claude-remote/config.json` with a random VAPID key pair, a random `hmac_secret`, and your hashed PIN. Save the returned `session_token` — you'll use it as `Authorization: Bearer <token>` on every subsequent request.

---

## §3 — Auto-start at boot (launchd)

Two services to install: the server itself + cloudflared.

### 3.1 Server service

```bash
USER=$(whoami)
PROJECT_PATH=$(pwd)

sed \
  -e "s|<USER>|$USER|g" \
  -e "s|<PROJECT_PATH>|$PROJECT_PATH|g" \
  infra/services/com.user.claude-remote.plist.template \
  > ~/Library/LaunchAgents/com.$USER.claude-remote.plist

launchctl load -w ~/Library/LaunchAgents/com.$USER.claude-remote.plist
```

### 3.2 Tunnel service

```bash
sed -e "s|<USER>|$USER|g" \
  infra/services/claude-remote-tunnel.plist.template \
  > ~/Library/LaunchAgents/com.$USER.claude-remote-tunnel.plist

launchctl load -w ~/Library/LaunchAgents/com.$USER.claude-remote-tunnel.plist
```

### 3.3 Verify

```bash
launchctl list | grep claude-remote
# Two entries — server and tunnel, both should show PIDs (not -)
```

Logs:

```bash
tail -f /tmp/claude-remote.out.log    # server stdout
tail -f /tmp/cloudflared.out.log      # tunnel stdout
```

To stop / restart:

```bash
launchctl unload ~/Library/LaunchAgents/com.$USER.claude-remote.plist
launchctl load   ~/Library/LaunchAgents/com.$USER.claude-remote.plist
```

---

## §4 — Mac sleep prevention (mandatory)

> The launchd plist above already wraps the server with `caffeinate -di`. This section explains what that does and the alternatives.

Both the server and tunnel daemons MUST keep running while you're away from the Mac. If macOS sleeps, your phone sessions stall.

### Option A — `caffeinate -di` (recommended; default in our plist)

`caffeinate -di` prevents:
- `-d`: display sleep (we don't really need this but it's harmless)
- `-i`: idle system sleep

The assertion is tied to the wrapped process's PID. When the server exits, the assertion is released. **This is the right default** — automatic, scoped, no global side effects.

### Option B — System Settings UI

Apple → System Settings → Energy (or Lock Screen) → "Prevent automatic sleeping on power adapter when the display is off". Affects all of macOS. Heavier hammer.

### Option C — `pmset` global override

```bash
sudo pmset -a sleep 0       # never sleep on any power source (not recommended)
sudo pmset -c sleep 0       # never sleep on AC only (better)
```

Persistent across reboots. Requires admin. Affects all of macOS.

### Verifying

```bash
pmset -g | grep sleep
# Look for: sleep 0    on AC power; or look for "assertions" with caffeinate's PID
pmset -g assertions
# Should show: "PreventSystemSleep" assertion held by your caffeinate process
```

### Detecting sleep events anyway

Even with these protections, the heartbeat in `src/server/src/sleep-guard.ts` will detect drift >30s and emit a `session_resumed_after_sleep` WS event. The phone UI shows a "Mac woke up" overlay (mock at `claude-remote-screen-mocks.html`).

---

## §5 — Security posture

| Concern | Mitigation |
|---|---|
| Public internet exposure | Cloudflare Tunnel only; server listens on 127.0.0.1 (no inbound firewall ports needed) |
| Brute force on PIN | Server-side exponential backoff (auth_log table) — feature-spec Story 1.5 |
| Hook callback exposure | Bound to 127.0.0.1 on a separate port; never proxied via Cloudflare |
| Session token theft | HMAC-signed token with 24h TTL; logged out via blocklist |
| Push subscription PII | Subscription stored in SQLite; pruned on 410 Gone |
| Mac sleep mid-session | `caffeinate -di` wrapper + heartbeat drift detection |
| Settings.json corruption (Mode B install) | jq read-merge-write pattern; preserves all unrelated user settings; marker `_managed_by:claude-remote` on managed entries |
| `apiKeySource` drift to API-key billing | Mandatory billing-model guard in `src/server/src/subprocess/parser.ts` — kills subprocess on first non-`"none"` init event |

**Optional hardening: Cloudflare Access.** Add a Zero Trust Access policy in front of the tunnel hostname to require Google/GitHub SSO before requests even reach your server. Doesn't replace PIN — it's an extra layer at the edge. Free tier covers a single user.

---

## §6 — Disaster recovery

| Scenario | Recovery |
|---|---|
| Lost PIN | Delete `~/.claude-remote/config.json` on the Mac → server prompts first-run setup again. ALL state is preserved (projects in SQLite, push subscriptions intact). |
| Tunnel credentials lost | Re-run `cloudflared tunnel login` and `cloudflared tunnel create claude-remote-2`; update DNS to point to the new tunnel ID. |
| Server crashed and won't restart | Check `/tmp/claude-remote.err.log`. Most common: missing `~/.claude-remote/` perms (chmod 700) or stale lockfile. |
| `~/.claude/settings.json` corruption | Re-run Mode B disable (POST /api/settings/mode-b/disable) — the installer's read-merge-write preserves only `_managed_by:claude-remote` entries on removal. If the file is irrecoverably broken, delete it and re-add your needed permissions via Claude Code. |
| Push not delivering | Check `GET /api/health/deep` → `push_subscriptions_active`. If >0 but no delivery, verify VAPID keys in `~/.claude-remote/config.json` haven't been rotated. |

---

## §7 — Cost summary

| Item | Cost |
|---|---|
| Cloudflare Tunnel | Free (one tunnel + custom domain) |
| Cloudflare Access (optional) | Free for 1 user |
| Claude usage | Subscription only — no API-key billing. Counts against your Claude Pro/Max rate limits (5h + weekly). |
| Mac power | Marginal (Mac is on anyway) |
| Domain | Whatever your registrar charges (~$10/year for `.com`) |


---

Built by **[Ishdeep S Sahni](https://www.ishdeepsahni.com)**.
