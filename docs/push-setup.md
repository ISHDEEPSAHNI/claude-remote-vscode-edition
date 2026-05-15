# Claude Remote — Push notification setup

VAPID-based Web Push for iOS PWA + Android + desktop browsers. No FCM/APNs relay needed in v1 — pure Web Push handles all three.

---

## §1 — VAPID keys

Generated automatically during first-run setup (`POST /api/auth/setup-pin`). Stored in `~/.claude-remote/config.json` under `vapid.public_key` / `vapid.private_key`. The public key is exposed via `GET /api/settings` as `vapid_public_key`; the private key never leaves the Mac.

If you want to regenerate (e.g., suspected key compromise):

```bash
# Stop the server first
launchctl unload ~/Library/LaunchAgents/com.<USER>.claude-remote.plist

# Delete the existing keys (this rotates them; existing subscriptions become invalid)
# Edit ~/.claude-remote/config.json and remove the entire "vapid" object.
# Restart the server — it'll detect missing keys and generate fresh ones.

launchctl load -w ~/Library/LaunchAgents/com.<USER>.claude-remote.plist
```

---

## §2 — Subscribe flow on the phone

1. User opens the tunnel URL on phone
2. (iOS only) User installs the PWA to Home Screen (banner prompts them — see §4)
3. User completes First-Run Setup (PIN entry)
4. User reaches "Step 3: Enable Notifications" — taps Enable
5. Browser shows the OS permission prompt
6. On grant: Service Worker subscribes to the push service, POSTs the subscription to `/api/push/subscribe`

The flow is implemented in `src/pwa/src/push/usePush.ts → enablePush()`.

---

## §3 — Per-platform behavior

| Platform | Works? | Notes |
|---|---|---|
| iOS 16.4+ Safari, PWA installed | ✅ Yes | Push works exactly like Android. Notification appears on lock screen and banner. |
| iOS 16.4+ Safari, not installed | ❌ No push | Foreground works; user sees persistent install banner directing them to Add to Home Screen. |
| iOS <16.4 | ❌ No push | Persistent banner explains. App still works in foreground. |
| Android Chrome | ✅ Yes | Native Web Push. No install needed. |
| Android Samsung Internet | ✅ Yes | Native Web Push. |
| macOS Safari 16+ | ✅ Yes | Standalone or browser tab both work. |
| Chrome desktop / Edge / Firefox | ✅ Yes | Native Web Push. |

---

## §4 — iOS install detection

Two detection signals (both required to declare "installed"):

1. `window.matchMedia('(display-mode: standalone)').matches` — true when launched from home-screen icon
2. `(navigator as any).standalone === true` — legacy iOS flag, same signal

Code: `src/pwa/src/push/usePush.ts → isInstalledStandalone()`.

If both are false on an iPhone-class UA, the iOS install banner shows. Once installed, the banner is removed permanently for that user.

---

## §5 — Notification format

Payload sent by the server (in `src/server/src/push/relay.ts → sendPushToAll`):

```json
{
  "title": "Approval needed (VS Code) — Bash",
  "body": "rm -rf ./node_modules",
  "tag": "approval-toolu_01ABC...",
  "data": {
    "tool_use_id": "toolu_01ABC...",
    "url": "/approval/toolu_01ABC...",
    "source": "vscode"
  }
}
```

The Service Worker (`src/pwa/public/sw.js`):
- Renders title with a `· VS Code` suffix if `data.source === "vscode"` (Story 11.4)
- Sets `tag` so repeat notifications for the same approval don't stack
- On click: focuses an existing window if one is open, navigates to `data.url`, else opens a new window

---

## §6 — Reliability targets (from PRD §10)

- Push notification received on phone within **3 seconds** p95
- Zero missed approvals (verified by 09 QA suite)

Measured by:
- Server logs the `push_sent_at` timestamp per pending approval
- The phone, on Service Worker receive, can post back a `push_received_at` via a debug endpoint (in dev only)
- Diff = end-to-end latency; track p95 in production via the server's audit log

---

## §7 — Failure modes & recovery

| Failure | Symptom | Recovery |
|---|---|---|
| Subscription 410 Gone | `web-push` throws, server prunes the subscription | User re-grants permission (Settings → Notifications → Re-enable) |
| Payload too large (>4KB) | `web-push` throws 413 | Server logs as developer error; consider trimming `body` / removing extra `data` |
| Server unreachable when push fires | No push sent | When server comes back, the next push attempt succeeds — but the approval may have timed out by then |
| iOS not installed | No push delivered | Persistent banner directs the user to install |
| Permission revoked by user mid-session | Service Worker fires `pushsubscriptionchange` event | User must re-grant via Settings → Notifications |

---

## §8 — Testing in dev

```bash
# Trigger a test push to all active subscriptions (dev only)
curl -X POST http://127.0.0.1:4000/api/push/test \
  -H "Authorization: Bearer <session_token>"

# Expected: { "delivered": true, "details": { "delivered": 1, "failed": 0, "pruned": 0 } }
# Your phone should buzz with "Test notification".
```

To test the iOS PWA install flow:
1. Open the tunnel URL in iOS Safari
2. Tap Share → Add to Home Screen
3. Open from the new home-screen icon — banner should disappear
4. Trigger a test push via the cURL above

Push timing in dev:

```bash
# Watch server logs for push lifecycle
tail -f /tmp/claude-remote.out.log | grep push
```


---

Built by **[Ishdeep S Sahni](https://www.ishdeepsahni.com)**.
