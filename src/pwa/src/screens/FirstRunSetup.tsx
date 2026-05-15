import { useState } from 'react';
import { useAuthStore } from '../stores/auth';
import { useLocalPinStore } from '../stores/local-pin';
import { enablePush } from '../push/usePush';

type Step = 'tunnel' | 'pair' | 'local-pin-set' | 'local-pin-confirm' | 'notifications' | 'done';

export function FirstRunSetup() {
  const { tunnelUrl: savedTunnelUrl, setTunnelUrl: saveTunnelUrl, setToken } = useAuthStore();
  const setLocalPin = useLocalPinStore((s) => s.setPin);

  const [step, setStep] = useState<Step>('tunnel');
  const [inputUrl, setInputUrl] = useState(savedTunnelUrl ?? '');
  const [pairingCode, setPairingCode] = useState('');
  const [firstPin, setFirstPin] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // Hold the issued token locally so we don't flip the auth store to
  // `authenticated` until the wizard is fully complete — otherwise App
  // routes us straight to /chat and skips the local PIN + notifications steps.
  const [pendingToken, setPendingToken] = useState<{ token: string; expires_at: string } | null>(null);

  const effectiveUrl = savedTunnelUrl ?? inputUrl;

  const testTunnel = async () => {
    if (!inputUrl.trim()) return;
    setError(null);
    setLoading(true);
    try {
      let url = inputUrl.trim().replace(/\/$/, '');
      if (!/^https?:\/\//i.test(url)) {
        url = `https://${url}`;
      }
      const res = await fetch(`${url}/api/health`, {
        signal: AbortSignal.timeout ? AbortSignal.timeout(8_000) : undefined,
      });
      if (res.redirected) {
        setError(`Tunnel is up but the URL is gated (Cloudflare Access). Open ${url} in your browser, sign in, then come back.`);
      } else if (res.ok) {
        saveTunnelUrl(url);
        setStep('pair');
      } else {
        setError(`Server responded with ${res.status}. Is claude-remote running?`);
      }
    } catch {
      setError(`Can't reach that URL. Check the tunnel is running on your Mac.`);
    } finally {
      setLoading(false);
    }
  };

  const submitPairing = async () => {
    const code = pairingCode.trim();
    if (!code) return;
    setLoading(true);
    setError(null);
    try {
      const url = effectiveUrl;
      const res = await fetch(`${url}/api/auth/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, tunnel_url: url }),
      });
      if (res.redirected) {
        setError(`Pairing was blocked by Cloudflare Access. Open ${url} in your browser, sign in to refresh your session, then retry.`);
        setLoading(false);
        return;
      }
      const body = (await res.json()) as { session_token?: string; expires_at?: string; reason?: string; message?: string };
      if (res.ok && body.session_token) {
        setPendingToken({ token: body.session_token, expires_at: body.expires_at ?? '' });
        setStep('local-pin-set');
      } else if (body.reason === 'EXPIRED') {
        setError('Pairing code expired — check your Mac terminal for a new one and try again.');
      } else if (body.reason === 'NOT_ARMED') {
        setError('No pairing code is active. Restart the server on your Mac to generate a fresh one.');
      } else {
        setError(body.message ?? 'That code didn’t match — check the terminal on your Mac and re-type it.');
      }
    } catch (err) {
      const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      setError(`DEBUG: ${msg} | URL: ${effectiveUrl}/api/auth/pair`);
    } finally {
      setLoading(false);
    }
  };

  const handlePinDigit = (digit: string) => {
    if (step === 'local-pin-set') {
      const next = pinInput + digit;
      setPinInput(next);
      if (next.length === 4) {
        setTimeout(() => {
          setFirstPin(next);
          setPinInput('');
          setError(null);
          setStep('local-pin-confirm');
        }, 120);
      }
    } else if (step === 'local-pin-confirm') {
      const next = pinInput + digit;
      setPinInput(next);
      if (next.length === 4) {
        setTimeout(async () => {
          if (next !== firstPin) {
            setError("PINs don't match — try again");
            setPinInput('');
            setFirstPin('');
            setStep('local-pin-set');
            return;
          }
          await setLocalPin(next);
          setPinInput('');
          setStep('notifications');
        }, 120);
      }
    }
  };

  const handleBackspace = () => setPinInput((p) => p.slice(0, -1));

  const stepNum = { tunnel: 1, pair: 2, 'local-pin-set': 3, 'local-pin-confirm': 3, notifications: 4, done: 5 }[step];

  return (
    <div className="flex flex-col items-center justify-center min-h-screen p-6 max-w-sm mx-auto w-full">
      {/* Progress dots */}
      <div className="flex gap-2 mb-2">
        {[1, 2, 3, 4, 5].map((n) => (
          <span
            key={n}
            className={`w-2 h-2 rounded-full transition-colors ${n <= stepNum ? 'bg-accent-500' : 'bg-border-default'}`}
          />
        ))}
      </div>
      <p className="text-xs text-text-muted mb-8">Step {stepNum} of 5</p>

      {/* Step 1 — Tunnel URL */}
      {step === 'tunnel' && (
        <div className="w-full">
          <h1 className="text-xl font-semibold text-center mb-2">Connect to your Mac</h1>
          <p className="text-sm text-text-secondary text-center mb-6">
            Paste the tunnel URL that's showing in your Mac terminal.
          </p>
          <input
            type="text"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={inputUrl}
            onChange={(e) => { setInputUrl(e.target.value); setError(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter') testTunnel(); }}
            placeholder="https://xxxx.trycloudflare.com"
            className="w-full bg-surface-2 border border-border-default rounded-md px-3 py-3 text-sm font-mono mb-3"
          />
          {error && <p className="text-danger text-xs mb-3">{error}</p>}
          <button
            type="button"
            onClick={testTunnel}
            disabled={!inputUrl.trim() || loading}
            className="w-full py-3 rounded-md bg-accent-500 text-[color:var(--text-on-accent)] font-semibold text-sm disabled:opacity-50"
          >
            {loading ? 'Testing…' : 'Test & continue'}
          </button>
        </div>
      )}

      {/* Step 2 — Pairing code */}
      {step === 'pair' && (
        <div className="w-full">
          <h1 className="text-xl font-semibold text-center mb-2">Pair this phone</h1>
          <p className="text-sm text-text-secondary text-center mb-2">
            Your Mac terminal is showing a pairing code right now.
          </p>
          <p className="text-xs text-text-muted text-center mb-6">
            Type it below. Example: <span className="font-mono">HAWK-RIVER-STONE-7</span>
          </p>
          <input
            type="text"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            value={pairingCode}
            onChange={(e) => { setPairingCode(e.target.value.toUpperCase()); setError(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter') submitPairing(); }}
            placeholder="HAWK-RIVER-STONE-7"
            className="w-full bg-surface-2 border border-border-default rounded-md px-3 py-3 text-sm font-mono tracking-wider mb-3"
          />
          {error && <p className="text-danger text-xs mb-3">{error}</p>}
          <button
            type="button"
            onClick={submitPairing}
            disabled={!pairingCode.trim() || loading}
            className="w-full py-3 rounded-md bg-accent-500 text-[color:var(--text-on-accent)] font-semibold text-sm disabled:opacity-50"
          >
            {loading ? 'Pairing…' : 'Pair'}
          </button>
        </div>
      )}

      {/* Step 3 — Local PIN (UI lock only) */}
      {(step === 'local-pin-set' || step === 'local-pin-confirm') && (
        <div className="w-full flex flex-col items-center">
          <h1 className="text-xl font-semibold text-center mb-2">
            {step === 'local-pin-set' ? 'Set a phone lock PIN' : 'Confirm PIN'}
          </h1>
          <p className="text-xs text-text-muted text-center mb-4 max-w-[260px]">
            {step === 'local-pin-set'
              ? 'This PIN stays on this phone. The Mac never sees it.'
              : 'Enter the same PIN again.'}
          </p>
          {error && <p className="text-danger text-xs mb-3 text-center">{error}</p>}

          <div className="flex gap-4 mb-8 mt-4">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className={`w-4 h-4 rounded-full border-2 transition-all ${
                  i < pinInput.length
                    ? 'bg-text-primary border-text-primary scale-110'
                    : 'bg-transparent border-border-strong'
                }`}
              />
            ))}
          </div>

          <div className="grid grid-cols-3 gap-3 w-full max-w-[280px]">
            {[1,2,3,4,5,6,7,8,9].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => handlePinDigit(String(n))}
                disabled={pinInput.length >= 4}
                className="aspect-square rounded-full bg-surface-2 border border-border-default text-text-primary text-xl font-medium active:scale-95 active:bg-surface-3 transition-all disabled:opacity-40"
              >
                {n}
              </button>
            ))}
            <div />
            <button
              type="button"
              onClick={() => handlePinDigit('0')}
              disabled={pinInput.length >= 4}
              className="aspect-square rounded-full bg-surface-2 border border-border-default text-text-primary text-xl font-medium active:scale-95 active:bg-surface-3 transition-all disabled:opacity-40"
            >
              0
            </button>
            <button
              type="button"
              onClick={handleBackspace}
              className="aspect-square rounded-full bg-transparent text-text-muted"
            >
              <span className="material-symbols-outlined">backspace</span>
            </button>
          </div>
        </div>
      )}

      {/* Step 4 — Notifications */}
      {step === 'notifications' && (
        <div className="w-full text-center">
          <span className="material-symbols-outlined text-[48px] text-accent-500 block mb-3">notifications_active</span>
          <h1 className="text-xl font-semibold mb-2">Enable Notifications</h1>
          <p className="text-sm text-text-secondary mb-6">
            Get push notifications when Claude needs approval — even when the app is backgrounded.
          </p>
          {error && <p className="text-danger text-xs mb-3">{error}</p>}
          <button
            type="button"
            disabled={loading}
            onClick={async () => {
              if (!pendingToken) { setStep('done'); return; }
              setLoading(true);
              setError(null);
              try {
                const url = effectiveUrl;
                const cfg = await (await fetch(`${url}/api/settings`, {
                  headers: { Authorization: `Bearer ${pendingToken.token}` },
                })).json() as { vapid_public_key?: string };
                if (!cfg.vapid_public_key) {
                  setError('Notifications unavailable — server missing VAPID key.');
                  return;
                }
                const result = await enablePush(url, pendingToken.token, cfg.vapid_public_key);
                if (!result.ok && result.reason === 'denied') {
                  setError('Permission denied. You can enable later in Settings.');
                  return;
                }
                setStep('done');
              } catch {
                setError('Could not enable notifications. You can enable later in Settings.');
              } finally {
                setLoading(false);
              }
            }}
            className="w-full py-3 rounded-md bg-accent-500 text-[color:var(--text-on-accent)] font-semibold text-sm mb-2 disabled:opacity-50"
          >
            {loading ? 'Enabling…' : 'Enable'}
          </button>
          <button
            type="button"
            onClick={() => setStep('done')}
            className="w-full py-3 rounded-md bg-surface-2 border border-border-default text-text-primary text-sm"
          >
            Skip for now
          </button>
        </div>
      )}

      {/* Step 5 — Done */}
      {step === 'done' && (
        <div className="w-full text-center">
          <span className="material-symbols-outlined text-[48px] text-success block mb-3">check_circle</span>
          <h1 className="text-xl font-semibold mb-2">You're in!</h1>
          <p className="text-sm text-text-secondary mb-6">
            Tap Projects to open a folder or Git repo, then start chatting with Claude.
          </p>
          <button
            type="button"
            onClick={() => {
              if (pendingToken) setToken(pendingToken.token, pendingToken.expires_at);
              window.location.href = '/chat';
            }}
            className="block w-full py-3 rounded-md bg-accent-500 text-[color:var(--text-on-accent)] font-semibold text-sm text-center"
          >
            Open Claude Remote
          </button>
        </div>
      )}
    </div>
  );
}
