import { useState } from 'react';
import { PinPad } from '../components/PinPad';
import { useAuthStore } from '../stores/auth';
import { useLocalPinStore } from '../stores/local-pin';

export function LockScreen() {
  const [error, setError] = useState<string | null>(null);
  const { tunnelUrl, sessionToken, setToken } = useAuthStore();
  const localPin = useLocalPinStore();

  const submit = async (pin: string) => {
    if (!tunnelUrl) return;
    setError(null);

    // Pairing-flow users (local PIN is set, server has no pin_hmac).
    if (localPin.isSet()) {
      const ok = await localPin.verifyPin(pin);
      if (!ok) {
        setError('Wrong PIN');
        return;
      }
      if (!sessionToken) {
        setError('Pair this phone again from the Mac terminal.');
        return;
      }
      try {
        const res = await fetch(`${tunnelUrl}/api/auth/refresh-stale`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ stale_token: sessionToken }),
        });
        if (res.ok) {
          const body = await res.json();
          setToken(body.session_token, body.expires_at);
          return;
        }
        if (res.status === 429) {
          const body = await res.json();
          setError(`Locked. Try again in ${body.retry_after_seconds}s.`);
          return;
        }
        setError('Session too old. Pair this phone again from the Mac terminal.');
      } catch {
        setError('Server unreachable. Check your Mac.');
      }
      return;
    }

    // Legacy server-PIN path — kept for users who set up before the
    // pairing-code flow landed.
    try {
      const res = await fetch(`${tunnelUrl}/api/auth/verify-pin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
      });
      const body = await res.json();
      if (res.ok) {
        setToken(body.session_token, body.expires_at);
      } else if (res.status === 429) {
        setError(`Locked. Try again in ${body.retry_after_seconds}s.`);
      } else {
        setError(`Wrong PIN. Attempts remaining: ${body.attempts_remaining ?? '?'}`);
      }
    } catch {
      setError('Server unreachable. Check your Mac.');
    }
  };

  return (
    <div className="flex flex-col items-center justify-center min-h-screen p-6">
      <h1 className="text-xl font-semibold mb-1">Claude Remote</h1>
      <p className="text-xs text-text-muted mb-8">Enter your PIN</p>
      <PinPad length={4} onComplete={submit} error={error} />
    </div>
  );
}
