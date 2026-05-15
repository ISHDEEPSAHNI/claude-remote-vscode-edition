import { NavLink, useLocation } from 'react-router-dom';
import { useApprovalsStore } from '../stores/approvals';

const TABS = [
  { to: '/chat', label: 'Chat', icon: 'chat' },
  { to: '/feed', label: 'Feed', icon: 'list_alt' },
  { to: '/files', label: 'Files', icon: 'folder' },
  { to: '/projects', label: 'Projects', icon: 'layers' },
  { to: '/settings', label: 'Settings', icon: 'tune' },
] as const;

export function BottomTabBar() {
  const { pathname } = useLocation();
  const pendingApprovals = useApprovalsStore((s) => s.count());

  if (['/lock', '/setup', '/approval', '/files/view'].some((p) => pathname.startsWith(p))) return null;

  return (
    <nav
      className="fixed bottom-0 left-0 right-0 grid grid-cols-5 bg-[var(--chrome-bg)] border-t border-border-subtle"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      {TABS.map((tab) => {
        const active = pathname === tab.to || (tab.to === '/files' && pathname.startsWith('/files'));
        return (
          <NavLink
            key={tab.to}
            to={tab.to}
            className={`flex flex-col items-center gap-0.5 py-2 text-[10px] relative ${
              active ? 'text-accent-500 font-semibold' : 'text-text-muted'
            }`}
          >
            <span className={`material-symbols-outlined ${active ? 'filled' : ''} text-[22px]`}>{tab.icon}</span>
            <span>{tab.label}</span>
            {tab.to === '/chat' && pendingApprovals > 0 && (
              <span className="absolute top-1 right-[15%] min-w-[16px] h-4 px-1 rounded-full bg-danger text-white text-[9px] font-bold flex items-center justify-center">
                {pendingApprovals}
              </span>
            )}
          </NavLink>
        );
      })}
    </nav>
  );
}
