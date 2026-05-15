#!/usr/bin/env bash
# Part of Remote Claude (VS Code edition) — https://www.ishdeepsahni.com — MIT
# Stop the claude-remote server + cloudflared tunnel cleanly.
# Idempotent — succeeds whether or not the processes are currently running.

set -uo pipefail

echo "→ stopping cloudflared tunnel"
pkill -f "cloudflared tunnel run" 2>/dev/null || true

echo "→ stopping claude-remote server (tsx watch + node)"
pkill -f "tsx watch" 2>/dev/null || true
pkill -f "src/index.ts" 2>/dev/null || true

sleep 1

# Belt-and-braces — anything still on :4000 dies hard.
if lsof -ti:4000 >/dev/null 2>&1; then
  echo "→ force-killing leftover process on :4000"
  lsof -ti:4000 | xargs -r kill -9 2>/dev/null || true
fi

sleep 1

REMAINING="$(ps -ef | grep -E "cloudflared|tsx watch|src/index" | grep -v grep | wc -l | tr -d ' ')"
PORT_FREE="$(lsof -ti:4000 || echo free)"

echo ""
echo "════════════════════════════════════════════════════════"
echo "  Claude Remote stopped."
echo "  Lingering processes: $REMAINING"
echo "  Port :4000: ${PORT_FREE/4000/in use by pid 4000}"
echo "════════════════════════════════════════════════════════"
