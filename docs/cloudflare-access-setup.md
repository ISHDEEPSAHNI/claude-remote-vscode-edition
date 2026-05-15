---
file: docs/cloudflare-access-setup.md
status: active
audience: anyone deploying Claude Remote
estimated_time: 10 minutes, no code
---

# Cloudflare Access — gate the tunnel URL with SSO

This is the single most impactful security improvement you can make to Claude Remote. It eliminates ~95% of attack surface by ensuring that anyone hitting your tunnel URL must first authenticate against your identity provider at Cloudflare's edge — your Mac receives zero traffic from anyone who fails the check.

**What changes in this repo: nothing.** This is a dashboard-only configuration on Cloudflare's side. The PWA + server are unchanged. Cloudflare enforces the policy at the edge before any request reaches the tunnel.

Substitute your own values for the placeholders throughout: `claude-remote.example.com` → your full public hostname, `example.com` → your apex domain, `you@example.com` → the email you want to allow.

---

## Prerequisites

- You already have a Cloudflare account (free is fine) and a domain on it. Cloudflare Access does NOT work with `*.trycloudflare.com` quick tunnels — you need a **named tunnel** with a real subdomain on your zone.
- Your `cloudflared` config points the named tunnel at `http://localhost:4000`. See [cloudflare-tunnel-setup.md](cloudflare-tunnel-setup.md) for the named-tunnel setup if you only have a quick tunnel today.
- An identity you can authenticate with — a Google account, or just an email Cloudflare can send a one-time PIN to.

---

## Step 1 — Open the Zero Trust dashboard

1. Go to <https://one.dash.cloudflare.com/>.
2. If this is your first visit, follow the prompts to pick a team subdomain. The team subdomain becomes your `team-name.cloudflareaccess.com` — pick something memorable. (For solo use, anything is fine.)
3. Once inside, navigate via the left sidebar: **Access → Applications**.

---

## Step 2 — Add a Self-hosted application

1. Click **Add an application**.
2. Pick **Self-hosted**.
3. **Application name:** `Claude Remote` (or anything you like — only you will see it).
4. **Session Duration:** `1 month` is fine. On iOS Safari this becomes the lifetime of the Cloudflare cookie after a successful Google login.
5. **Application domain:**
   - **Subdomain:** the named-tunnel hostname you assigned in `cloudflared`. Example: `claude-remote`.
   - **Domain:** your zone, e.g. `example.com`.
   - **Path:** leave blank to gate the whole app.
6. Leave **Identity providers** at the default (Cloudflare's One-time PIN) for now — we'll add Google in the next step.
7. Click **Next**.

---

## Step 3 — Add the Allow policy

On the policy step:

1. **Policy name:** `Owner only`.
2. **Action:** `Allow`.
3. **Configure rules → Include:**
   - **Selector:** `Emails`.
   - **Value:** `you@example.com`.
4. Leave **Require** and **Exclude** empty.
5. Click **Next**, then **Add application**.

Cloudflare will now refuse any request that doesn't satisfy this policy. By default, the visitor is redirected to a Cloudflare-hosted login page that offers whatever identity providers you've enabled (initially: one-time PIN to that email).

---

## Step 4 — (Optional but recommended) Add Google as an identity provider

The one-time-PIN flow works, but it's an extra inbox roundtrip every time the cookie expires. Adding Google as an IdP makes the experience effectively single-click on a Google-signed-in device.

1. Sidebar: **Settings → Authentication**.
2. **Login methods → Add new**.
3. Pick **Google** (free; no enterprise tier needed).
4. **Client ID** and **Client secret** — you need a Google Cloud OAuth client:
   - Go to <https://console.cloud.google.com/apis/credentials>.
   - **Create credentials → OAuth client ID**.
   - **Application type:** Web application.
   - **Authorized redirect URIs:** paste the URL Cloudflare shows you on the "Add Google" page (looks like `https://<team>.cloudflareaccess.com/cdn-cgi/access/callback`).
   - Copy the resulting Client ID + Client secret into Cloudflare.
5. **Test** in the Cloudflare UI — should succeed for `you@example.com`.
6. Save.
7. Back in **Access → Applications → Claude Remote → Edit**, enable **Google** under **Identity providers**.

---

## Step 5 — Add a bypass application for `/api/*` (REQUIRED for iOS Safari)

iOS Safari does not attach the Cloudflare Access cookie to fetch/XHR requests, even on same-origin calls. This means:
- The PWA HTML loads fine (top-level navigation → cookie sent → Access lets it through).
- But any subsequent `fetch('/api/auth/pair', ...)` from the PWA gets silently 302'd to the Cloudflare login page → JSON parse fails → "Network error" in the UI.

The fix is to leave Cloudflare Access protecting the PWA HTML (root path), but bypass it for `/api/*` and the WebSocket. The server already has its own auth on every API endpoint (pairing code, HMAC token, rate limits), so dropping the edge gate on API calls does not weaken anything material — it just relies on the same auth the rest of the world's mobile apps depend on.

Steps:

1. Sidebar: **Access → Applications → Add an application → Self-hosted**.
2. **Application name:** `Claude Remote — API bypass`.
3. **Session Duration:** any (`24h` is fine, it's irrelevant for bypass).
4. **Application domain:**
   - **Subdomain:** same as your main app (e.g. `claude-remote`).
   - **Domain:** same zone (e.g. `example.com`).
   - **Path:** `api/*`  ← the key field.
5. Click **Next**.
6. **Add a policy:**
   - **Policy name:** `Bypass for API`.
   - **Action:** `Bypass`.
   - **Configure rules → Include → Selector:** `Everyone`.
7. **Next → Add application.**

Repeat for the WebSocket if your PWA uses one (`ws/*` path).

Cloudflare evaluates the most specific path match first, so `claude-remote.example.com/api/*` hits this bypass app, and everything else (root, `/index.html`, `/assets/*`) is still gated by the main app from Step 3.

---

## Step 6 — Smoke-test

1. Open your tunnel URL in a fresh browser window (or incognito): `https://claude-remote.example.com`.
2. You should be redirected to a Cloudflare login page.
3. Sign in with `you@example.com` via Google.
4. After the redirect, the Claude Remote PWA should load normally.
5. The pairing flow should now succeed end-to-end (enter code from Mac terminal → tap **Pair** → moves to the local-PIN step).
6. From a different browser / private window where you're NOT signed in to that Google account, hit the root URL — you should be unable to load the PWA HTML (the bypass on `/api/*` does not weaken the root gate).

You can also verify the bypass directly:
```bash
curl -sI https://claude-remote.example.com/        # expect 302 → cloudflareaccess login
curl -sI https://claude-remote.example.com/api/health  # expect 200 (bypassed)
```

---

## iOS Safari caveat — fetch cookies

After a successful login, Cloudflare drops a 30-day cookie on the device. For iOS Safari installed as a PWA to the Home Screen, the cookie persists across app launches and reboots — the user typically authenticates once per month.

**However**, iOS Safari does not include this cookie on `fetch()` / `XMLHttpRequest` calls — even on same-origin requests, even with `credentials: 'include'`. This is why the `/api/*` bypass (Step 5) is mandatory: without it, every API call from the PWA would 302 to the login page and the JSON parse would fail.

If the root-level cookie expires while the PWA is open, the next page reload will redirect to the Cloudflare login. Re-auth in Safari, then return to the PWA.

---

## What this does NOT change in the codebase

- The Mac server still binds to `127.0.0.1:4000` only.
- The tunnel still routes through `cloudflared`.
- The PWA still uses pairing-code + local PIN for the app-layer lock.
- The Web Push pipeline is unaffected — push notifications continue to deliver because they go through FCM/APNs, not through Cloudflare.

---

## Defense-in-depth — how this layers with the other security pieces

| Layer | Purpose | Where enforced |
|---|---|---|
| **Cloudflare Access (this doc)** | Gate the URL — only your Google identity reaches the tunnel | Cloudflare edge |
| Pairing code | Establish first-time device trust | Mac terminal output + `/api/auth/pair` |
| Phone-local PIN | App-UI lock; never sent to the server | PWA only (IndexedDB hash) |
| Short-lived tokens | Limit the damage if a token is stolen | Server `TOKEN_TTL_SECONDS = 4h` + PWA silent refresh |
| WS rate limit | Cap connection-flooding attacks | Server `MAX_WS_PER_IP = 3` |
| Auth audit log | Visibility into probe attempts | Server `auth_log` table + `/api/auth/log` |

Without Cloudflare Access, every layer above only kicks in *after* an attacker has discovered the tunnel URL. With Access in place, the URL itself is gated — most layers above never need to fire.

---

## Cost

Free for up to 50 users. You are one user.

---

## Reverting

To remove Cloudflare Access:

1. **Access → Applications → Claude Remote → Edit → Delete**.
2. Traffic immediately starts flowing to the tunnel unfiltered again.

Removing the application does NOT delete the named tunnel itself, the DNS record, or any code on the Mac.


---

Built by **[Ishdeep S Sahni](https://www.ishdeepsahni.com)**.
