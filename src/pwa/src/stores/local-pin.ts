/**
 * Local PIN — phone-side UI lock.
 *
 * After Security Layer 2, the server never sees the PIN. It is stored only
 * on this device, validated locally before unlocking the UI. The persisted
 * value is a SHA-256 hash plus a per-device salt; the cleartext PIN is never
 * written to storage.
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface LocalPinStore {
  pin_hash: string | null;
  pin_salt: string | null;
  setPin: (pin: string) => Promise<void>;
  verifyPin: (pin: string) => Promise<boolean>;
  clear: () => void;
  isSet: () => boolean;
}

async function hash(pin: string, saltHex: string): Promise<string> {
  const data = new TextEncoder().encode(`${saltHex}:${pin}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomSaltHex(): string {
  const arr = new Uint8Array(16);
  crypto.getRandomValues(arr);
  return Array.from(arr).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const useLocalPinStore = create<LocalPinStore>()(
  persist(
    (set, get) => ({
      pin_hash: null,
      pin_salt: null,
      setPin: async (pin: string) => {
        const salt = randomSaltHex();
        const pin_hash = await hash(pin, salt);
        set({ pin_hash, pin_salt: salt });
      },
      verifyPin: async (pin: string) => {
        const { pin_hash, pin_salt } = get();
        if (!pin_hash || !pin_salt) return false;
        const test = await hash(pin, pin_salt);
        return test === pin_hash;
      },
      clear: () => set({ pin_hash: null, pin_salt: null }),
      isSet: () => Boolean(get().pin_hash),
    }),
    {
      name: 'claude-remote-local-pin',
      partialize: (state) => ({ pin_hash: state.pin_hash, pin_salt: state.pin_salt }),
    },
  ),
);
