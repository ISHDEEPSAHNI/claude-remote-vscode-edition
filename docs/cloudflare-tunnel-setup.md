---
file: docs/cloudflare-tunnel-setup.md
status: active
audience: anyone deploying Claude Remote on their own Mac
estimated_time: 15 minutes, 1 manual browser step
---

# Cloudflare Tunnel setup

Companion to [cloudflare-access-setup.md](cloudflare-access-setup.md). That file covers the **edge gate** (who's allowed to reach the URL). This file covers the **tunnel** (how traffic gets from the public URL to your Mac's localhost).

You need BOTH for the production setup to work:
- A named tunnel routing `<your-subdomain>.<your-zone>` → `http://localhost:4000` (this file)
- A Zero Trust Access application protecting that hostname (the other file)

Throughout this walkthrough, **substitute your own values** wherever you see a placeholder:

| Placeholder | Replace with |
|---|---|
| `<your-zone>` / `example.com` | the apex domain you've added to Cloudflare (e.g. `mydomain.com`) |
| `<your-subdomain>` / `claude-remote` | the subdomain you want for the PWA (e.g. `claude` → `claude.mydomain.com`) |
| `claude-remote.example.com` | the full public hostname you end up with |
| `<your-team>` | your Cloudflare Zero Trust team subdomain (you'll pick this in step 1 of the Access setup) |
| `you@example.com` | the email you'll authenticate with |
| `<your-tunnel-id>` | the UUID `cloudflared tunnel create` prints when you run it |

---

## Prerequisites

- Cloudflare account with your zone (e.g. `example.com`) added.
- The Access application already exists in Zero Trust (see [cloudflare-access-setup.md](cloudflare-access-setup.md)). You can do this step either before or after the tunnel — order doesn't matter.
- `node` + `npm` installed (the claude-remote server needs them — covered in [SETUP.md](../SETUP.md)).
- Terminal access on the Mac.

---

## Step 1 — Install cloudflared

If you have Homebrew, the one-liner is `brew install cloudflared`. Otherwise (no Homebrew on this Mac), grab the binary directly — same thing, just no package manager:

```bash
mkdir -p ~/.local/bin
case "$(uname -m)" in
  arm64) URL="https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-arm64.tgz" ;;
  *)     URL="https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-amd64.tgz" ;;
esac
curl -fsSL "$URL" -o /tmp/cloudflared.tgz
tar -xzf /tmp/cloudflared.tgz -C ~/.local/bin
chmod +x ~/.local/bin/cloudflared
```

Add `~/.local/bin` to PATH (skip if you used Homebrew):

```bash
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshenv
source ~/.zshenv
cloudflared --version  # should print 2026.x.x or newer
```

---

## Step 2 — Authenticate with Cloudflare (one-time, browser step)

```bash
cloudflared tunnel login
```

This prints a URL like `https://dash.cloudflare.com/argotunnel?aud=&callback=...`. **Open it in your browser**, pick `example.com` from the zone list, click **Authorize**.

Cloudflare drops a cert at `~/.cloudflared/cert.pem`. The `cloudflared` process in the terminal exits on its own once that's written. No further auth ever required on this Mac.

---

## Step 3 — Create the named tunnel

```bash
cloudflared tunnel create claude-remote
```

Output looks like:

```
Tunnel credentials written to /Users/<you>/.cloudflared/<tunnel-id>.json.
Created tunnel claude-remote with id <tunnel-id>
```

**Note the tunnel ID** — you'll paste it into `config.yml` in step 5. You can also look it up later with `cloudflared tunnel list`.

---

## Step 4 — Route DNS

```bash
cloudflared tunnel route dns claude-remote claude-remote.example.com
```

If the hostname already has a DNS record (e.g. you previously experimented), Cloudflare refuses. Override with:

```bash
cloudflared tunnel route dns --overwrite-dns claude-remote claude-remote.example.com
```

This creates (or replaces) a proxied CNAME `agent` → `<tunnel-id>.cfargotunnel.com` on the `example.com` zone. You can verify in the Cloudflare dashboard → `example.com` → DNS → Records.

---

## Step 5 — Write the tunnel config

Create `~/.cloudflared/config.yml`. Replace `<tunnel-id>` with the ID printed in step 3.

```yaml
tunnel: claude-remote
credentials-file: /Users/YOUR_USERNAME/.cloudflared/<tunnel-id>.json

ingress:
  - hostname: claude-remote.example.com
    service: http://localhost:4000
  - service: http_status:404
```

The wildcard `service: http_status:404` at the bottom is required — cloudflared rejects configs without a catch-all rule.

---

## Step 6 — Boot the server + run the tunnel

In one terminal, start the claude-remote server:

```bash
cd /path/to/claude-remote
npm run dev:server
```

Wait until you see `server listening port: 4000`. Open a second terminal and run the tunnel:

```bash
cloudflared tunnel run claude-remote
```

You'll see `Registered tunnel connection` lines for several Cloudflare POPs (usually 4 — one per region the closest data center serves). That means traffic for `claude-remote.example.com` will now flow through Cloudflare → your tunnel → localhost:4000.

---

## Step 7 — Smoke-test

From the same Mac (or any device that DOESN'T have your Cloudflare Access session cookie yet):

```bash
curl -sI https://claude-remote.example.com/
```

You want to see:

```
HTTP/2 302
location: https://<your-team>.cloudflareaccess.com/cdn-cgi/access/login/...
```

A `302 → login` is the **correct** answer for the root path. It means:
- DNS resolved
- Cloudflare's edge accepted the request
- Cloudflare Access policy is gating the URL
- Your tunnel is reachable from Cloudflare

If you got a `200 OK` instead, your Access policy isn't applied — go back to the [Access setup](cloudflare-access-setup.md) and add a policy with your email.

Now verify the **API bypass** is in place (see Step 5 in the Access setup doc):

```bash
curl -sI https://claude-remote.example.com/api/health
```

You want `HTTP/2 200` (not 302). If you get a 302 here, the `/api/*` bypass application is missing — iOS Safari's PWA pairing flow will fail with "Network error" because fetch/XHR cannot carry the Access cookie. Add the bypass app per [cloudflare-access-setup.md](cloudflare-access-setup.md) Step 5 before continuing.

Then open `https://claude-remote.example.com` in a browser:
1. Cloudflare login page appears
2. Authenticate with your IdP (Google, one-time PIN, etc.)
3. You're redirected to the claude-remote PWA
4. From the PWA, complete first-run pairing using the code from the Mac terminal

---

## Step 8 — (Optional) Keep the tunnel running on reboot

For daily use, install the tunnel as a launchd service:

```bash
sudo cloudflared service install
```

This reads `~/.cloudflared/config.yml` and registers a system service that starts on boot and restarts if it crashes. To confirm it's running:

```bash
sudo launchctl list | grep cloudflared
```

To stop it:

```bash
sudo launchctl unload /Library/LaunchDaemons/com.cloudflare.cloudflared.plist
```

For the claude-remote server itself, see `infra/services/` (launchd plist stubs).

---

## Replicating on another Mac

On a fresh Mac:

1. Steps 1, 2 (install + login) — required.
2. **Skip step 3 if you want the same tunnel on both machines.** Two Macs can't share one named tunnel because the credentials file is keyed to a single device. You'd create a SECOND named tunnel (e.g. `claude-remote-laptop`) with a different hostname (e.g. `agent-laptop.example.com`) and add it to the same Access application.
3. Steps 4–7 as written.

Alternative for "I want this same Mac's tunnel from anywhere" — that's not a thing tunnels do. Each tunnel binds to one machine.

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `Failed to add route: code: 1003` | DNS record `claude-remote.example.com` already exists | `cloudflared tunnel route dns --overwrite-dns claude-remote claude-remote.example.com` |
| `502 Bad Gateway` from public URL after Cloudflare login | Tunnel running but server isn't | `curl http://localhost:4000/api/health` on Mac — if that fails, restart `npm run dev:server` |
| Public URL returns `200 OK` straight away (no Access login) | Access policy missing or `claude-remote.example.com` not the application domain | Re-check the Access app's destination in the Zero Trust dashboard |
| `cloudflared tunnel list` works but tunnel is "inactive" | Tunnel created but never run | `cloudflared tunnel run claude-remote` |
| `cert.pem missing` errors | Step 2 never completed | Re-run `cloudflared tunnel login` and click through the browser auth |
| Tunnel works from Mac but not phone | iOS Safari needs an installed PWA for push; for HTTPS access alone, no install needed | If it's only push that's missing — install the PWA to Home Screen |
| PWA loads but pairing shows "Network error" on iPhone | iOS Safari does not send the Cloudflare Access cookie on fetch/XHR — every `/api/*` call gets 302'd to the CF login HTML and JSON parse fails | Add an Access application for `claude-remote.example.com/api/*` with action `Bypass` / `Everyone` (see [cloudflare-access-setup.md](cloudflare-access-setup.md) Step 5). The server's own pairing-code + HMAC + rate-limit layers still gate `/api/*`. |
| `curl -sI https://claude-remote.example.com/api/health` returns 302 | API bypass app not configured | Same fix as the row above |

---

## What's at `~/.cloudflared/` after setup

```
cert.pem                              # auth cert (from step 2)
<tunnel-id>.json                      # tunnel credentials (from step 3)
config.yml                            # your routing config (from step 5)
```

All three are required to run the tunnel. **Don't commit them to git** — `cert.pem` and the `.json` credentials file grant full control of the tunnel.

---

## What you end up with — placeholder shape

| | Example value |
|---|---|
| Tunnel name | `claude-remote` (your choice — same name across docs) |
| Tunnel ID | a UUID generated by `cloudflared tunnel create` |
| Public hostname | `claude-remote.example.com` (your subdomain on your zone) |
| Forwards to | `http://localhost:4000` |
| Cloudflare team subdomain | `<your-team>.cloudflareaccess.com` (chosen when you first opened Zero Trust) |
| Access policy | `Allow → Emails include → you@example.com` |

The tunnel ID and credentials are unique per Mac. On a different machine you'd regenerate them via step 3.

---

Built by **[Ishdeep S Sahni](https://www.ishdeepsahni.com)**.

These IDs are not secrets but are unique to this setup. On a different Mac, you'd generate new ones in steps 3 and use those instead.
