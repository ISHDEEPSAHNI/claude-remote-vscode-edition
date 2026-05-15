# Remote Claude (VS Code edition)

> Drive Claude Code from your phone. Approve tool calls, observe VS Code sessions, and prompt new work — without being at your Mac.

Built by **[Ishdeep S Sahni](https://www.ishdeepsahni.com)**.

---

## What it is

A mobile PWA + Mac server that lets you stay in the loop with Claude Code when you're away from your workstation. Two operating modes work side by side:

- **Mode A — phone-initiated.** You type a prompt on the phone; the server spawns a `claude` subprocess on the Mac and streams the response back to you in real time. Approvals for tool calls (Bash, Edit, Write…) appear as a popup card on the phone.
- **Mode B — attach to VS Code.** When you (or anyone) runs `claude` from a terminal or via the VS Code extension, a user-level PreToolUse hook routes every tool-call approval to your phone. A dedicated "VS Code Activity" screen mirrors the conversation in real time, read-only.

`AskUserQuestion` tool calls render as **tappable option cards** on the phone with a free-text "Other / add a note" textarea. Your answer is fed back to Claude as if you'd typed it.

## What you get

| | |
|---|---|
| **Mac server** | Node.js 20 · Fastify · `ws` · `better-sqlite3` · `simple-git` · binds to `127.0.0.1:4000` only |
| **Phone PWA** | React 18 · Vite · TypeScript · Tailwind · Zustand · Service Worker + Web Push |
| **Edge** | Cloudflare Tunnel (named) · Cloudflare Access (Zero Trust) for SSO at the edge |
| **Auth** | Out-of-band pairing code → HMAC session token (4h, silent refresh) + phone-local PIN (never travels) |
| **Persistence** | Mac-side work continues regardless of phone connectivity, backgrounding, lock, force-close, or offline |

## Quick start

1. Install prereqs (`Node 20+`, Claude Code CLI, `cloudflared`).
2. `git clone` this repo, `npm install --workspaces`.
3. Set up your Cloudflare tunnel + Access app (15 min one-time):
   - [docs/cloudflare-tunnel-setup.md](docs/cloudflare-tunnel-setup.md) — the tunnel.
   - [docs/cloudflare-access-setup.md](docs/cloudflare-access-setup.md) — the SSO gate (and the mandatory `/api/*` bypass policy).
4. `npm run dev:server` + `cloudflared tunnel run claude-remote`.
5. Open the public URL on your phone, complete first-run pairing.

Full walkthrough: [SETUP.md](SETUP.md). End-user guide with screenshots: [claude-remote-user-guide.html](claude-remote-user-guide.html).

## How it works

```
┌─────────────────┐                        ┌─────────────────────────────────────┐
│ iPhone PWA      │                        │ Mac                                 │
│ (Safari, Add    │   WSS over HTTPS       │  ┌────────────────────────────┐    │
│  to Home Screen)│ ──────────────────────►│  │ claude-remote server (4000)│    │
│                 │  ◄─────────────────────│  │  Fastify · WebSocket       │    │
└────────┬────────┘   Cloudflare Tunnel    │  └──┬───────────────┬─────────┘    │
         │                                 │     │               │              │
         │ Web Push (VAPID)                │     ▼               ▼              │
         │ ◄───── Cloudflare Workers ◄────────┐  ┌──spawn──┐  ┌──hook──────────┐│
         │        FCM / APNs               │  │  │ claude  │  │ PreToolUse hook││
         │                                 │  └──│ subproc │──│ on every tool  ││
         │                                 │     └─────────┘  │ call (Mode A+B)││
         │                                 │                  └────────────────┘│
         │                                 └─────────────────────────────────────┘
         │
         │  Cloudflare Access (Zero Trust SSO) gates the URL at the edge.
         │  Server never sees unauthenticated traffic.
```

## Security layers

1. **Cloudflare Access** — Zero Trust SSO at the edge. Strangers can't even reach your server.
2. **Out-of-band pairing code** — printed to the Mac terminal on first boot. The phone redeems it once. No public "set my PIN" endpoint.
3. **HMAC session tokens** — 4-hour TTL, silent refresh.
4. **Phone-local PIN** — UI lock only; never sent to the server. Salted SHA-256 hash in IndexedDB.
5. **WS rate limit** — `MAX_WS_PER_IP = 3` to cap connection flooding.
6. **Auth audit log** — masked IPs visible in Settings.

## License

MIT — see [LICENSE](LICENSE).

---

Built by **[Ishdeep S Sahni](https://www.ishdeepsahni.com)**.
