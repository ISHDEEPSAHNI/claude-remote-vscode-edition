import { useState } from 'react';
import { shouldShowIosInstallBanner, checkPushSupport } from '../push/usePush';

export function IOSInstallBanner() {
  const [show] = useState(shouldShowIosInstallBanner);
  const [sheetOpen, setSheetOpen] = useState(false);

  if (!show) return null;
  const support = checkPushSupport();
  const versionBlocked = support.iosVersionSupported === false;

  return (
    <>
      <div className="bg-warning/15 border-b border-warning/30 px-3 py-2 flex items-start gap-2 text-xs">
        <span className="material-symbols-outlined text-warning text-[16px]">ios_share</span>
        <span className="flex-1">
          {versionBlocked ? (
            <>iOS 16.4+ required for notifications. Chat works without it.</>
          ) : (
            <>
              <b className="text-text-primary">Install to Home Screen</b> for approval notifications.{' '}
              <button type="button" onClick={() => setSheetOpen(true)} className="text-accent-500 underline">
                Show how
              </button>
            </>
          )}
        </span>
      </div>

      {sheetOpen && (
        <div className="fixed inset-0 z-30 flex items-end bg-black/40" onClick={() => setSheetOpen(false)}>
          <div className="bg-surface-3 w-full rounded-t-lg p-4" onClick={(e) => e.stopPropagation()}>
            <div className="w-9 h-1 bg-text-muted rounded-full mx-auto mb-4" />
            <h3 className="font-semibold mb-3">Install Claude Remote</h3>
            <div className="text-xs text-text-secondary leading-relaxed space-y-2">
              <div>
                <b className="text-text-primary">1.</b> Tap the Share button{' '}
                <span className="material-symbols-outlined text-[14px] text-accent-500 align-text-bottom">ios_share</span>
              </div>
              <div>
                <b className="text-text-primary">2.</b> Tap "Add to Home Screen"
              </div>
              <div>
                <b className="text-text-primary">3.</b> Open from the home-screen icon
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSheetOpen(false)}
              className="w-full mt-4 py-2.5 rounded-md bg-surface-2 border border-border-default text-sm"
            >
              I'll do this later
            </button>
          </div>
        </div>
      )}
    </>
  );
}
