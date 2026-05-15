#!/usr/bin/env bash
# Part of Remote Claude (VS Code edition) — https://www.ishdeepsahni.com — MIT
# Start the claude-remote server + cloudflared tunnel idempotently.
# - If port 4000 is already bound, leave the server alone.
# - If `cloudflared tunnel run claude-remote` is already running, leave it alone.
# - Always print the latest pairing code from the server log (if any).
#
# Designed to be runnable from anywhere — finds npm via nvm, cloudflared via
# Homebrew or ~/.local/bin, and locates the repo via a relative anchor.

set -uo pipefail

REPO_ROOT="$( cd "$( dirname "${BASH_SOURCE[0]}" )/.." && pwd )"
SERVER_LOG="/tmp/claude-remote-server.log"
TUNNEL_LOG="/tmp/cloudflared.log"

# Locate node/npm even if this script is invoked with a barebones PATH (cron, etc.)
if ! command -v npm >/dev/null 2>&1; then
  if [ -d "$HOME/.nvm/versions/node" ]; then
    LATEST_NODE="$(ls -1 "$HOME/.nvm/versions/node" | sort -V | tail -1)"
    if [ -n "$LATEST_NODE" ]; then
      export PATH="$HOME/.nvm/versions/node/$LATEST_NODE/bin:$PATH"
    fi
  fi
fi

# Locate cloudflared (Homebrew first, then user-local install).
CLOUDFLARED="$(command -v cloudflared || true)"
if [ -z "$CLOUDFLARED" ] && [ -x "$HOME/.local/bin/cloudflared" ]; then
  CLOUDFLARED="$HOME/.local/bin/cloudflared"
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "ERROR: npm not found on PATH. Install Node (nvm or Homebrew) first." >&2
  exit 1
fi
if [ -z "$CLOUDFLARED" ]; then
  echo "ERROR: cloudflared not found. See docs/cloudflare-tunnel-setup.md Step 1." >&2
  exit 1
fi

# ── 1. Server on :4000 ────────────────────────────────────────────────────────
if lsof -ti:4000 >/dev/null 2>&1; then
  SERVER_PID="$(lsof -ti:4000)"
  echo "✓ server already running on :4000 (pid $SERVER_PID)"
else
  echo "→ starting server in background (log: $SERVER_LOG)"
  ( cd "$REPO_ROOT" && nohup npm run dev:server >"$SERVER_LOG" 2>&1 & )
  # Wait up to 20s for it to actually bind :4000.
  for i in $(seq 1 20); do
    if lsof -ti:4000 >/dev/null 2>&1; then break; fi
    sleep 1
  done
  if lsof -ti:4000 >/dev/null 2>&1; then
    echo "✓ server up on :4000 (pid $(lsof -ti:4000))"
  else
    echo "ERROR: server did not bind :4000 within 20s. Tail of log:" >&2
    tail -20 "$SERVER_LOG" >&2
    exit 1
  fi
fi

# ── 2. Cloudflared tunnel ─────────────────────────────────────────────────────
if pgrep -f "cloudflared tunnel run" >/dev/null 2>&1; then
  TUNNEL_PID="$(pgrep -f "cloudflared tunnel run" | head -1)"
  echo "✓ tunnel already running (pid $TUNNEL_PID)"
else
  echo "→ starting cloudflared tunnel in background (log: $TUNNEL_LOG)"
  nohup "$CLOUDFLARED" tunnel run claude-remote >"$TUNNEL_LOG" 2>&1 &
  # Wait up to 20s for at least one edge connection to register.
  for i in $(seq 1 20); do
    if grep -q "Registered tunnel connection" "$TUNNEL_LOG" 2>/dev/null; then break; fi
    sleep 1
  done
  if grep -q "Registered tunnel connection" "$TUNNEL_LOG" 2>/dev/null; then
    echo "✓ tunnel up ($(grep -c "Registered tunnel connection" "$TUNNEL_LOG") edge connections)"
  else
    echo "WARN: tunnel didn't register an edge connection in 20s. Tail of log:" >&2
    tail -10 "$TUNNEL_LOG" >&2
  fi
fi

# ── 3. Surface the pairing code (if the server printed one) ───────────────────
CODE_LINE="$(grep "Pairing code:" "$SERVER_LOG" 2>/dev/null | tail -1 | sed -E 's/.*Pairing code: ([A-Z0-9-]+).*/\1/')"

# ── 4. Find the public hostname from ~/.cloudflared/config.yml ────────────────
TUNNEL_HOSTNAME=""
if [ -f "$HOME/.cloudflared/config.yml" ]; then
  # macOS BSD sed: use POSIX char class instead of \s (GNU-only).
  TUNNEL_HOSTNAME="$(grep -E "^[[:space:]]*-?[[:space:]]*hostname:" "$HOME/.cloudflared/config.yml" | head -1 | sed -E 's/.*hostname:[[:space:]]*//')"
fi

echo ""
echo "════════════════════════════════════════════════════════"
echo "  Claude Remote is up."
[ -n "$TUNNEL_HOSTNAME" ] && echo "  Public URL:    https://$TUNNEL_HOSTNAME"
echo "  Local server:  http://localhost:4000"
if [ -n "$CODE_LINE" ]; then
  echo "  Pairing code:  $CODE_LINE"
  echo "  (Codes expire 10 min after the server prints them.)"
else
  echo "  Pairing code:  none in the log — server likely already paired."
fi
echo "  Server log:    $SERVER_LOG"
echo "  Tunnel log:    $TUNNEL_LOG"
echo "════════════════════════════════════════════════════════"
