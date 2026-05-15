import { sendStop } from '../lib/ws-client';

export function StopButton() {
  return (
    <button
      type="button"
      onClick={() => sendStop()}
      className="self-center inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-danger text-[color:var(--text-on-danger)] font-semibold text-xs"
    >
      <span className="material-symbols-outlined text-base">stop</span>
      Stop
    </button>
  );
}
