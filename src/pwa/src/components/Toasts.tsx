import { useToastsStore } from '../stores/toasts';

const KIND_STYLE: Record<string, { bg: string; icon: string }> = {
  info: { bg: 'bg-info', icon: 'info' },
  success: { bg: 'bg-success', icon: 'check_circle' },
  warning: { bg: 'bg-accent-500', icon: 'warning' },
  danger: { bg: 'bg-danger', icon: 'error' },
};

export function Toasts() {
  const toasts = useToastsStore((s) => s.toasts);
  const dismiss = useToastsStore((s) => s.dismiss);
  if (toasts.length === 0) return null;
  return (
    <div className="fixed top-2 left-1/2 -translate-x-1/2 z-[8000] flex flex-col gap-1.5 w-[92%] max-w-md pointer-events-none">
      {toasts.map((t) => {
        const style = KIND_STYLE[t.kind] ?? KIND_STYLE.info!;
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => dismiss(t.id)}
            data-testid={`toast-${t.kind}`}
            className={`pointer-events-auto flex items-start gap-2 text-left px-3 py-2 rounded-md text-white shadow-md ${style.bg}`}
          >
            <span className="material-symbols-outlined text-base shrink-0 mt-0.5">{style.icon}</span>
            <span className="flex-1 min-w-0">
              <span className="block text-xs font-semibold">{t.text}</span>
              {t.detail && <span className="block text-[10px] opacity-90 truncate font-mono">{t.detail}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}
