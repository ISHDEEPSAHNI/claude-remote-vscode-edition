import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';

type DefaultPolicy = 'default-deny' | 'default-allow' | 'prompt-locally';

interface Config {
  approval_timeout_seconds: number;
  modes: {
    mode_a_enabled: true;
    mode_b_enabled: boolean;
    default_policy_offline: DefaultPolicy;
    trusted_cwds?: string[];
  };
}

interface ActiveProjectResponse {
  project: { project_id: string; name: string; working_dir: string } | null;
}

const TIMEOUTS = [
  { value: 300, label: '5 min' },
  { value: 900, label: '15 min' },
  { value: 1800, label: '30 min' },
  { value: 3600, label: '60 min' },
  { value: 0, label: 'Never' },
];

const POLICIES: { value: DefaultPolicy; label: string; sub: string }[] = [
  { value: 'default-deny', label: 'Default-deny', sub: 'Safer — denies any tool call if phone unreachable when timeout fires' },
  { value: 'default-allow', label: 'Default-allow', sub: 'Faster — allows tool calls when phone is offline' },
  { value: 'prompt-locally', label: 'Prompt locally', sub: "Falls back to claude CLI's own permission prompt on the Mac" },
];

export function SettingsApprovalBehavior() {
  const navigate = useNavigate();
  const [config, setConfig] = useState<Config | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toggling, setToggling] = useState(false);

  useEffect(() => {
    api.get<Config>('/api/settings').then(setConfig).catch((err) => setError(String(err)));
  }, []);

  const updateMode = async (mode_b_enabled: boolean) => {
    setToggling(true);
    try {
      if (mode_b_enabled) {
        await api.post('/api/settings/mode-b/enable');
      } else {
        await api.post('/api/settings/mode-b/disable');
      }
      const fresh = await api.get<Config>('/api/settings');
      setConfig(fresh);
    } catch (err) {
      setError(String(err));
    } finally {
      setToggling(false);
    }
  };

  const updateConfig = async (patch: Partial<Config>) => {
    try {
      await api.patch('/api/settings', patch);
      const fresh = await api.get<Config>('/api/settings');
      setConfig(fresh);
    } catch (err) {
      setError(String(err));
    }
  };

  if (!config) {
    return (
      <div className="p-4">
        {error ? <p className="text-danger text-xs">{error}</p> : <p className="text-xs text-text-muted">Loading…</p>}
      </div>
    );
  }

  return (
    <div className="min-h-screen pb-[80px]">
      <header
        className="sticky top-0 z-20 flex items-center gap-2 px-3 py-2 bg-[var(--chrome-bg)] border-b border-border-subtle"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 8px)' }}
      >
        <button type="button" onClick={() => navigate('/settings')} className="p-1">
          <span className="material-symbols-outlined text-text-secondary">arrow_back_ios_new</span>
        </button>
        <span className="flex-1 text-sm font-semibold">Sessions & VS Code</span>
      </header>

      <div className="p-4">
        {/* ─── Session sources ─── */}
        <h2 className="text-sm font-semibold mb-1">Session sources</h2>
        <p className="text-xs text-text-muted mb-3">
          Choose which Claude sessions route their tool-call approvals to this phone.
        </p>

        <div className="space-y-2 mb-5">
          {/* Mode A — always on */}
          <div className="flex items-center gap-3 p-3 bg-surface-2 rounded-md">
            <div className="flex-1">
              <div className="text-sm font-medium">Phone-initiated prompts</div>
              <div className="text-[10px] text-text-muted mt-0.5">
                Type a prompt in the Chat tab → the server spawns a fresh claude session
              </div>
            </div>
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-success/20 text-success">
              Always on
            </span>
          </div>

          {/* Mode B — VS Code attach */}
          <button
            type="button"
            disabled={toggling}
            onClick={() => updateMode(!config.modes.mode_b_enabled)}
            className="w-full flex items-center gap-3 p-3 bg-surface-2 rounded-md text-left disabled:opacity-60"
          >
            <div className="flex-1">
              <div className="text-sm font-medium flex items-center gap-2">
                <span className="material-symbols-outlined text-[16px] text-text-secondary">code</span>
                VS Code integration
              </div>
              <div className="text-[10px] text-text-muted mt-0.5">
                {config.modes.mode_b_enabled
                  ? 'Active — approval requests from any claude session on your Mac (including VS Code) route to this phone'
                  : 'Off — enable to receive approvals from VS Code Claude sessions without being at the keyboard'}
              </div>
            </div>
            {/* Toggle switch */}
            <div
              className={`w-9 rounded-full relative transition-colors flex-shrink-0 ${
                config.modes.mode_b_enabled ? 'bg-success' : 'bg-surface-4'
              }`}
              style={{ height: '22px' }}
            >
              <div
                className={`absolute top-0.5 w-[18px] h-[18px] bg-white rounded-full transition-transform ${
                  config.modes.mode_b_enabled ? 'translate-x-[16px]' : 'left-0.5'
                }`}
              />
            </div>
          </button>

          {config.modes.mode_b_enabled && (
            <p className="text-[10px] text-text-muted px-1">
              A hook is installed at <span className="font-mono">~/.claude/settings.json</span>. It fires for every claude invocation on your Mac — including VS Code's — and routes approval decisions here.
            </p>
          )}

          {config.modes.mode_b_enabled && (
            <button
              type="button"
              data-testid="vscode-activity-link"
              onClick={() => navigate('/vscode-activity')}
              className="w-full flex items-center gap-3 p-3 bg-surface-2 rounded-md text-left mt-2 border border-border-default"
            >
              <span className="material-symbols-outlined text-[16px] text-accent-500">monitor_heart</span>
              <span className="flex-1 text-sm font-medium">View VS Code activity</span>
              <span className="material-symbols-outlined text-text-muted text-base">chevron_right</span>
            </button>
          )}
        </div>

        {/* ─── Trusted projects (cwd allowlist) ─── */}
        {config.modes.mode_b_enabled && (
          <TrustedCwds
            cwds={config.modes.trusted_cwds ?? []}
            onChange={(next) => updateConfig({ modes: { ...config.modes, trusted_cwds: next } })}
          />
        )}

        {/* ─── Default policy ─── */}
        <h2 className="text-sm font-semibold mb-1">Default policy when phone is offline</h2>
        <p className="text-xs text-text-muted mb-3">
          What happens to a pending approval if the phone doesn't respond before the timeout.
        </p>
        <div className="space-y-1.5 mb-5">
          {POLICIES.map((p) => {
            const active = config.modes.default_policy_offline === p.value;
            return (
              <button
                key={p.value}
                type="button"
                onClick={() => updateConfig({ modes: { ...config.modes, default_policy_offline: p.value } })}
                className={`w-full flex items-center gap-2.5 p-2.5 rounded-md text-left ${
                  active ? 'border border-accent-500 bg-surface-2' : 'bg-surface-2'
                }`}
              >
                <div
                  className={`w-4 h-4 rounded-full border-2 flex-shrink-0 ${
                    active ? 'border-accent-500' : 'border-border-strong'
                  } relative`}
                >
                  {active && <div className="absolute inset-[3px] bg-accent-500 rounded-full" />}
                </div>
                <div className="flex-1">
                  <div className="text-xs font-medium">{p.label}</div>
                  <div className="text-[10px] text-text-muted mt-0.5">{p.sub}</div>
                </div>
              </button>
            );
          })}
        </div>

        {/* ─── Approval timeout ─── */}
        <h2 className="text-sm font-semibold mb-1">Approval timeout</h2>
        <p className="text-xs text-text-muted mb-3">
          How long the server waits for your response before applying the default policy.
        </p>
        <div className="bg-surface-2 rounded-md divide-y divide-border-subtle">
          {TIMEOUTS.map((t) => {
            const active = config.approval_timeout_seconds === t.value;
            return (
              <button
                key={t.value}
                type="button"
                onClick={() => updateConfig({ approval_timeout_seconds: t.value })}
                className="w-full flex items-center justify-between p-3 text-sm"
              >
                <span>{t.label}</span>
                {active && (
                  <span className="material-symbols-outlined text-accent-500 text-[18px]">check</span>
                )}
              </button>
            );
          })}
        </div>

        {error && <p className="text-danger text-xs mt-3">{error}</p>}
      </div>
    </div>
  );
}

interface TrustedCwdsProps {
  cwds: string[];
  onChange: (next: string[]) => void;
}

function TrustedCwds({ cwds, onChange }: TrustedCwdsProps) {
  const [draft, setDraft] = useState('');
  const [activeProjectDir, setActiveProjectDir] = useState<string | null>(null);

  useEffect(() => {
    api.get<ActiveProjectResponse>('/api/projects/active')
      .then((r) => setActiveProjectDir(r.project?.working_dir ?? null))
      .catch(() => {});
  }, []);

  const add = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return;
    if (cwds.includes(trimmed)) return;
    onChange([...cwds, trimmed]);
    setDraft('');
  };

  const remove = (value: string) => {
    onChange(cwds.filter((c) => c !== value));
  };

  const canTrustActive = activeProjectDir && !cwds.includes(activeProjectDir);

  return (
    <div className="mt-5">
      <h2 className="text-sm font-semibold mb-1">Trusted projects (auto-approve)</h2>
      <p className="text-xs text-text-muted mb-3">
        Working-directory prefixes that auto-approve every Mode B tool call. Use this for your local dev project so VS Code doesn't ping your phone for every Edit/Bash.
      </p>

      <div className="space-y-1.5 mb-3">
        {cwds.length === 0 ? (
          <p className="text-[10px] text-text-muted italic">No trusted projects. Every Mode B tool call routes to this phone.</p>
        ) : (
          cwds.map((cwd) => (
            <div key={cwd} className="flex items-center gap-2 bg-surface-2 rounded-md p-2">
              <span className="material-symbols-outlined text-[14px] text-success">verified</span>
              <span className="flex-1 text-[11px] font-mono truncate">{cwd}</span>
              <button
                type="button"
                data-testid={`trusted-cwd-remove-${cwd}`}
                onClick={() => remove(cwd)}
                className="text-text-muted hover:text-danger"
              >
                <span className="material-symbols-outlined text-[16px]">close</span>
              </button>
            </div>
          ))
        )}
      </div>

      <div className="flex items-center gap-1.5 mb-2">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') add(draft); }}
          placeholder="/Users/you/work/project"
          data-testid="trusted-cwd-input"
          className="flex-1 bg-surface-2 border border-border-default rounded-md px-2.5 py-1.5 text-[11px] font-mono"
        />
        <button
          type="button"
          onClick={() => add(draft)}
          disabled={!draft.trim()}
          data-testid="trusted-cwd-add"
          className="px-3 py-1.5 rounded-md bg-accent-500 text-[color:var(--text-on-accent)] text-xs font-semibold disabled:opacity-40"
        >
          Add
        </button>
      </div>

      {canTrustActive && (
        <button
          type="button"
          data-testid="trusted-cwd-trust-active"
          onClick={() => add(activeProjectDir!)}
          className="w-full px-3 py-2 rounded-md bg-surface-2 border border-border-default text-xs"
        >
          Trust the active project: <span className="font-mono text-text-muted">{activeProjectDir}</span>
        </button>
      )}
    </div>
  );
}
