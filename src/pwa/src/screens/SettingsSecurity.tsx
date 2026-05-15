import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useLocalPinStore } from '../stores/local-pin';

type AuthLogEntry = {
  attempt_at: string;
  ip_address_masked: string | null;
  result: string;
};

export function SettingsSecurity() {
  const navigate = useNavigate();
  const { setPin, verifyPin, isSet } = useLocalPinStore();

  const [step, setStep] = useState<'current' | 'new' | 'confirm' | 'done'>('current');
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [logEntries, setLogEntries] = useState<AuthLogEntry[] | null>(null);
  const [logError, setLogError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<{ entries: AuthLogEntry[] }>('/api/auth/log?limit=50')
      .then((r) => setLogEntries(r.entries))
      .catch((err) => setLogError((err as Error).message));
  }, []);

  const submit = async () => {
    if (newPin !== confirmPin) {
      setError("PINs don't match");
      setStep('new');
      setNewPin('');
      setConfirmPin('');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      if (isSet()) {
        const ok = await verifyPin(currentPin);
        if (!ok) {
          setError('Current PIN is incorrect');
          setStep('current');
          setCurrentPin('');
          setNewPin('');
          setConfirmPin('');
          return;
        }
      }
      await setPin(newPin);
      setStep('done');
    } finally {
      setSubmitting(false);
    }
  };

  const PinField = ({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) => (
    <div className="space-y-2">
      <label className="text-sm font-medium block">{label}</label>
      <input
        type="password"
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={4}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 4))}
        className="w-full bg-surface-2 border border-border-default rounded-md px-3 py-3 text-2xl text-center font-mono tracking-widest"
      />
    </div>
  );

  const resultBadge = (r: string) => {
    const cls =
      r === 'success' ? 'bg-success/15 text-success'
      : r === 'fail' ? 'bg-danger/15 text-danger'
      : 'bg-accent-500/15 text-accent-500';
    return <span className={`px-1.5 py-0.5 rounded text-[10px] uppercase tracking-wider ${cls}`}>{r}</span>;
  };

  return (
    <div className="min-h-screen pb-[80px]">
      <header className="sticky top-0 z-20 flex items-center gap-2 px-3 py-2 bg-[var(--chrome-bg)] border-b border-border-subtle" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 8px)' }}>
        <button type="button" onClick={() => navigate('/settings')} className="p-1">
          <span className="material-symbols-outlined text-text-secondary">arrow_back_ios_new</span>
        </button>
        <span className="flex-1 text-sm font-semibold">Security</span>
      </header>

      <div className="p-4 space-y-6">
        {/* Local PIN — UI lock only */}
        <section className="space-y-3">
          <div>
            <h2 className="text-base font-semibold">Change PIN</h2>
            <p className="text-xs text-text-muted mt-1">
              This PIN locks the app on this phone. The Mac never sees it.
            </p>
          </div>
          {error && <p className="text-danger text-xs">{error}</p>}

          {step === 'current' && isSet() && (
            <>
              <PinField value={currentPin} onChange={setCurrentPin} label="Current PIN" />
              <button
                type="button"
                disabled={currentPin.length !== 4}
                onClick={() => setStep('new')}
                className="w-full py-3 rounded-md bg-accent-500 text-[color:var(--text-on-accent)] font-semibold disabled:opacity-50"
              >
                Next
              </button>
            </>
          )}
          {(step === 'current' && !isSet()) || step === 'new' ? (
            <>
              <PinField value={newPin} onChange={setNewPin} label={isSet() ? 'New PIN' : 'Set PIN'} />
              <button
                type="button"
                disabled={newPin.length !== 4}
                onClick={() => setStep('confirm')}
                className="w-full py-3 rounded-md bg-accent-500 text-[color:var(--text-on-accent)] font-semibold disabled:opacity-50"
              >
                Next
              </button>
            </>
          ) : null}
          {step === 'confirm' && (
            <>
              <PinField value={confirmPin} onChange={setConfirmPin} label="Confirm new PIN" />
              <button
                type="button"
                disabled={confirmPin.length !== 4 || submitting}
                onClick={submit}
                className="w-full py-3 rounded-md bg-accent-500 text-[color:var(--text-on-accent)] font-semibold disabled:opacity-50"
              >
                {submitting ? 'Updating…' : isSet() ? 'Change PIN' : 'Set PIN'}
              </button>
            </>
          )}
          {step === 'done' && (
            <div className="text-center py-8">
              <span className="material-symbols-outlined text-success text-[48px]">check_circle</span>
              <p className="mt-3 text-sm">PIN updated.</p>
              <button onClick={() => navigate('/settings')} className="mt-4 text-accent-500 text-sm">Back to Settings</button>
            </div>
          )}
        </section>

        {/* Auth audit log */}
        <section className="space-y-2">
          <div>
            <h2 className="text-base font-semibold">Access log</h2>
            <p className="text-xs text-text-muted mt-1">
              Recent connection attempts — useful if you see attempts from IPs you don't recognise.
            </p>
          </div>
          {logError && <p className="text-danger text-xs">{logError}</p>}
          {!logEntries && !logError && <p className="text-xs text-text-muted">Loading…</p>}
          {logEntries && logEntries.length === 0 && (
            <p className="text-xs text-text-muted">No attempts logged yet.</p>
          )}
          {logEntries && logEntries.length > 0 && (
            <div className="rounded-md border border-border-default divide-y divide-border-subtle overflow-hidden">
              {logEntries.map((e, i) => (
                <div key={i} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    {resultBadge(e.result)}
                    <span className="font-mono text-text-muted truncate">
                      {e.ip_address_masked ?? '—'}
                    </span>
                  </div>
                  <span className="text-text-muted whitespace-nowrap">
                    {new Date(e.attempt_at).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
