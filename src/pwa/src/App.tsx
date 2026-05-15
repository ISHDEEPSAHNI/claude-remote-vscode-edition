import { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useAuthStore } from './stores/auth';
import { useApprovalsStore } from './stores/approvals';
import { LockScreen } from './screens/LockScreen';
import { ChatScreen } from './screens/ChatScreen';
import { ProjectsScreen } from './screens/ProjectsScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { SettingsApprovalBehavior } from './screens/SettingsApprovalBehavior';
import { SettingsAppearance } from './screens/SettingsAppearance';
import { SettingsNotifications } from './screens/SettingsNotifications';
import { SettingsConnection } from './screens/SettingsConnection';
import { SettingsGitAuth } from './screens/SettingsGitAuth';
import { SettingsSecurity } from './screens/SettingsSecurity';
import { VsCodeActivityScreen } from './screens/VsCodeActivityScreen';
import { FirstRunSetup } from './screens/FirstRunSetup';
import { ApprovalScreen } from './screens/ApprovalScreen';
import { OutputFeedScreen } from './screens/OutputFeedScreen';
import { FileBrowserScreen } from './screens/FileBrowserScreen';
import { FileViewerScreen } from './screens/FileViewerScreen';
import { BottomTabBar } from './components/BottomTabBar';
import { IOSInstallBanner } from './components/IOSInstallBanner';
import { ErrorOverlay } from './components/ErrorOverlay';
import { Toasts } from './components/Toasts';
import { ApprovalCard } from './components/ApprovalCard';
import { sendApprovalResponse, connectWs } from './lib/ws-client';
import { api } from './lib/api';
import { applyTheme, watchAutoTheme, type Theme } from './lib/theme';
import { startTokenRefresh } from './lib/token-refresh';
import { registerServiceWorker } from './push/usePush';

/**
 * Global approval overlay — auto-surfaces on top of any screen when a tool-call
 * approval arrives. This is the key UX: the user doesn't need to navigate anywhere.
 */
function GlobalApprovalOverlay() {
  const pending = useApprovalsStore((s) => s.pending);
  const resolve = useApprovalsStore((s) => s.resolve);

  // Get the FIRST pending approval (most recent) to show
  const firstEntry = Array.from(pending.values())[0];
  if (!firstEntry) return null;

  return (
    <div
      className="fixed inset-0 z-[9000] flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.55)' }}
    >
      <div className="w-full max-w-md">
        {pending.size > 1 && (
          <div className="text-center text-xs text-text-muted mb-2">
            {pending.size} approvals pending
          </div>
        )}
        <ApprovalCard
          // Key by tool_use_id so React remounts when the queue advances —
          // otherwise the next approval inherits sending=true from the click
          // that cleared the previous one and the buttons stay stuck.
          key={firstEntry.tool_use_id}
          approval={firstEntry}
          onApprove={(reason) => {
            sendApprovalResponse(firstEntry.tool_use_id, 'allow', reason);
            resolve(firstEntry.tool_use_id);
          }}
          onDeny={(reason) => {
            sendApprovalResponse(firstEntry.tool_use_id, 'deny', reason);
            resolve(firstEntry.tool_use_id);
          }}
        />
      </div>
    </div>
  );
}

export function App() {
  const { state, init } = useAuthStore();

  // Init on mount + re-init whenever the tab becomes visible again
  useEffect(() => {
    init();
    // Register the service worker so push events can be delivered when the
    // tab is backgrounded. Idempotent — the browser dedupes registrations.
    registerServiceWorker().catch(() => { /* logged inside */ });
    const onVisible = () => {
      if (document.visibilityState === 'visible') init();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [init]);

  // Apply theme once authenticated
  useEffect(() => {
    if (state !== 'authenticated') return;
    api
      .get<{ theme: Theme }>('/api/settings')
      .then((cfg) => {
        applyTheme(cfg.theme);
        watchAutoTheme(cfg.theme === 'auto');
      })
      .catch(() => {});
  }, [state]);

  // Silently refresh the 4-hour session token at its halfway point so users
  // never get bounced to the lock screen mid-session.
  useEffect(() => {
    if (state !== 'authenticated') return;
    return startTokenRefresh();
  }, [state]);

  // Connect the WebSocket from the app root so EVERY screen — not just
  // ChatScreen — receives push events (approvals, vscode_session_started,
  // toasts). Previously this lived in ChatScreen.useEffect, which meant the
  // VS Code Activity screen was deaf to events until you visited Chat first.
  useEffect(() => {
    if (state !== 'authenticated') return;
    const auth = useAuthStore.getState();
    if (auth.tunnelUrl && auth.sessionToken) {
      connectWs(auth.tunnelUrl, auth.sessionToken);
    }
  }, [state]);

  if (state === 'loading') {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', color: 'var(--text-muted)', fontFamily: 'system-ui, sans-serif' }}>
        Connecting…
      </div>
    );
  }

  if (state === 'server_unreachable') {
    return (
      <div
        style={{
          position: 'fixed', inset: 0, zIndex: 9999,
          background: '#0e121a',
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
          textAlign: 'center', padding: '24px', gap: '16px',
          fontFamily: 'system-ui, sans-serif', color: '#f2f4f7',
        }}
      >
        <span className="material-symbols-outlined" style={{ fontSize: '48px', color: '#f59e0b' }}>cloud_off</span>
        <h1 style={{ fontSize: '20px', fontWeight: 600, margin: 0 }}>Server unreachable</h1>
        <p style={{ fontSize: '14px', color: '#b8bfcc', maxWidth: '280px', margin: 0 }}>
          Can't reach your Mac. Make sure cloudflared and the server are running, then tap Retry.
        </p>
        <button
          onClick={() => init()}
          style={{
            marginTop: '8px', padding: '14px 32px', borderRadius: '8px',
            background: '#ff9900', color: '#0e121a', fontWeight: 700,
            fontSize: '15px', border: 'none', cursor: 'pointer',
            WebkitTapHighlightColor: 'transparent',
          }}
        >
          Retry
        </button>
      </div>
    );
  }

  if (state === 'needs_setup') {
    return (
      <BrowserRouter>
        <FirstRunSetup />
      </BrowserRouter>
    );
  }

  if (state === 'locked' || state === 'unauthenticated') {
    return (
      <BrowserRouter>
        <LockScreen />
      </BrowserRouter>
    );
  }

  return (
    <BrowserRouter>
      <IOSInstallBanner />
      <Routes>
        <Route path="/" element={<Navigate to="/chat" replace />} />
        <Route path="/chat" element={<><ChatScreen /><BottomTabBar /></>} />
        <Route path="/feed" element={<><OutputFeedScreen /><BottomTabBar /></>} />
        <Route path="/files" element={<><FileBrowserScreen /><BottomTabBar /></>} />
        <Route path="/files/view" element={<FileViewerScreen />} />
        <Route path="/projects" element={<><ProjectsScreen /><BottomTabBar /></>} />
        <Route path="/settings" element={<><SettingsScreen /><BottomTabBar /></>} />
        <Route path="/settings/approval-behavior" element={<SettingsApprovalBehavior />} />
        <Route path="/settings/appearance" element={<SettingsAppearance />} />
        <Route path="/settings/notifications" element={<SettingsNotifications />} />
        <Route path="/settings/connection" element={<SettingsConnection />} />
        <Route path="/settings/git-auth" element={<SettingsGitAuth />} />
        <Route path="/settings/security" element={<SettingsSecurity />} />
        <Route path="/vscode-activity" element={<VsCodeActivityScreen />} />
        <Route path="/approval/:toolUseId" element={<ApprovalScreen />} />
      </Routes>
      {/* Global approval overlay — auto-surfaces on ANY screen when a tool-call arrives */}
      <GlobalApprovalOverlay />
      <ErrorOverlay />
      <Toasts />
    </BrowserRouter>
  );
}
