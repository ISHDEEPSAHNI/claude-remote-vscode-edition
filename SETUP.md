# Setup — Remote Claude (VS Code edition)

End-to-end setup guide. ~10 minutes if you've used Node + Cloudflare before.

---

## Prerequisites

```bash
# 1. Claude Code CLI — Claude Remote drives it as a subprocess.
npm install -g @anthropic-ai/claude-code

# 2. Node.js 20+
node --version   # must be v20 or later
```

You also need:
- A Cloudflare account with a domain on it (any plan, free is fine).
- macOS — the server uses launchd for auto-start and assumes a Mac is the host.
- `cloudflared` — see [docs/cloudflare-tunnel-setup.md](docs/cloudflare-tunnel-setup.md) Step 1.

---

## Clone and install

```bash
git clone <your-fork-url> claude-remote-vscode
cd claude-remote-vscode
npm install --workspaces
npm run typecheck   # both workspaces should be clean
```

---

## Run it locally

Two terminals:

```bash
# Terminal 1 — server (Node + Fastify on 127.0.0.1:4000)
npm run dev:server

# Terminal 2 — Cloudflare tunnel to expose port 4000 over HTTPS
cloudflared tunnel run claude-remote
```

The server prints a one-time pairing code on first boot. Note it down — you'll need it on the phone during first-run setup.

For the production setup (named tunnel + Cloudflare Access gate), follow [docs/cloudflare-tunnel-setup.md](docs/cloudflare-tunnel-setup.md) then [docs/cloudflare-access-setup.md](docs/cloudflare-access-setup.md). The second doc has a **mandatory Step 5** (API bypass app) that you must add — without it the PWA pairing flow fails on iOS Safari.

---

## Convenience slash commands

If you're driving the project from Claude Code, two slash commands are bundled:

| Command | What it does |
|---|---|
| `/start-tunnel` | Idempotently boots `npm run dev:server` + `cloudflared tunnel run` if they aren't already running; prints the pairing code. |
| `/stop-tunnel`  | Stops both processes cleanly. |

Equivalent shell scripts live in `scripts/start-tunnel.sh` and `scripts/stop-tunnel.sh`.

---

## Running tests

```bash
# Server unit tests (vitest)
npm run test:server

# PWA unit tests
npm run test --workspace=@claude-remote/pwa

# Full e2e suite (Playwright — requires the server to be running)
npx playwright install chromium    # one-time
npx playwright test --headed
```

---

## What's in this repo

| Path | Purpose |
|---|---|
| `src/server/` | Node + Fastify backend, WebSocket gateway, hook callback, subprocess adapter, push relay |
| `src/pwa/` | React 18 + Vite PWA |
| `infra/services/` | launchd plist stubs for auto-starting the server + tunnel on Mac boot |
| `infra/tunnel/` | `cloudflared` config templates |
| `scripts/` | `start-tunnel.sh` + `stop-tunnel.sh` |
| `docs/` | Cloudflare tunnel + Access + push notification setup guides |
| `claude-remote-user-guide.html` | End-user walkthrough — install + first-run + day-to-day usage |
| `claude-remote-design-system.html` | Visual design tokens reference |
| `claude-remote-screen-mocks.html` | UI mocks for every screen |
| `.claude/commands/` | Slash commands for Claude Code users |
| `tests/` | Playwright e2e + node test scripts |

---

Built by **[Ishdeep S Sahni](https://www.ishdeepsahni.com)**.
