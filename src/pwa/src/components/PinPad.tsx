import { useState, useEffect, useRef } from 'react';

interface PinPadProps {
  length?: 4 | 6;
  onComplete: (pin: string) => void;
  error?: string | null;
  showBiometric?: boolean;
  onBiometric?: () => void;
}

export function PinPad({ length = 4, onComplete, error, showBiometric, onBiometric }: PinPadProps) {
  const [pin, setPin] = useState('');
  const [shake, setShake] = useState(false);
  // Track which error we've already shaken for (avoids re-triggering on same error)
  const shakenForError = useRef<string | null>(null);

  // React-safe: run shake + clear only when a NEW error arrives
  useEffect(() => {
    if (error && error !== shakenForError.current) {
      shakenForError.current = error;
      setShake(true);
      setPin('');
      const t = setTimeout(() => setShake(false), 600);
      return () => clearTimeout(t);
    }
    if (!error) {
      shakenForError.current = null;
    }
  }, [error]);

  const handleKey = (key: string) => {
    if (key === 'back') {
      setPin((p) => p.slice(0, -1));
      return;
    }
    if (pin.length >= length) return;
    const next = pin + key;
    setPin(next);
    if (next.length === length) {
      // Small delay so user sees all 4 dots filled before callback fires
      setTimeout(() => {
        onComplete(next);
        setPin('');
      }, 120);
    }
  };

  return (
    <div className="flex flex-col items-center gap-6">
      <div className={`flex gap-4 transition-transform ${shake ? 'animate-bounce' : ''}`}>
        {Array.from({ length }).map((_, i) => (
          <div
            key={i}
            className={`w-3.5 h-3.5 rounded-full border-2 transition-all ${
              i < pin.length
                ? 'bg-text-primary border-text-primary scale-110'
                : 'bg-transparent border-border-strong'
            }`}
          />
        ))}
      </div>

      {error && <div className="text-danger text-xs text-center px-4">{error}</div>}

      <div className="grid grid-cols-3 gap-3 px-2">
        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => handleKey(String(n))}
            className="aspect-square w-16 rounded-full bg-surface-2 border border-border-default text-text-primary text-xl font-medium active:scale-95 active:bg-surface-3 transition-all"
          >
            {n}
          </button>
        ))}
        <button
          type="button"
          onClick={() => onBiometric?.()}
          className="aspect-square w-16 rounded-full bg-transparent text-text-muted"
        >
          {showBiometric ? <span className="material-symbols-outlined">face</span> : null}
        </button>
        <button
          type="button"
          onClick={() => handleKey('0')}
          className="aspect-square w-16 rounded-full bg-surface-2 border border-border-default text-text-primary text-xl font-medium active:scale-95 active:bg-surface-3 transition-all"
        >
          0
        </button>
        <button
          type="button"
          onClick={() => handleKey('back')}
          className="aspect-square w-16 rounded-full bg-transparent text-text-muted"
        >
          <span className="material-symbols-outlined">backspace</span>
        </button>
      </div>
    </div>
  );
}
