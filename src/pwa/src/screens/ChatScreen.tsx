import { useEffect, useRef } from 'react';
import { StatusBar } from '../components/StatusBar';
import { MessageBubble } from '../components/MessageBubble';
import { InputBar } from '../components/InputBar';
import { useMessagesStore } from '../stores/messages';
import { useSessionStore } from '../stores/session';
import { sendStop } from '../lib/ws-client';
import { useAuthStore } from '../stores/auth';
import { api } from '../lib/api';

interface PersistedMessage {
  message_id: string;
  project_id: string;
  session_id: string | null;
  kind: 'user' | 'assistant' | 'system';
  text: string;
  created_at: string;
}

export function ChatScreen() {
  const { messages, loaded_for_project_id, replace } = useMessagesStore();
  const { sessions, activeProject } = useSessionStore();
  // tunnelUrl/sessionToken no longer needed here — WS lives in App.tsx now
  void useAuthStore;
  const bottomRef = useRef<HTMLDivElement | null>(null);

  // Load persisted conversation history whenever the active project changes,
  // OR when the chat screen mounts. The server is the source of truth — the
  // localStorage cache is just for offline view between fetches.
  useEffect(() => {
    const pid = activeProject?.project_id ?? null;
    if (!pid) return;
    api.get<{ messages: PersistedMessage[] }>(`/api/messages?project_id=${encodeURIComponent(pid)}&limit=200`)
      .then((res) => {
        const restored = res.messages.map((m) => ({
          id: m.message_id, kind: m.kind, text: m.text, timestamp: m.created_at,
        }));
        replace(restored, pid);
      })
      .catch(() => { /* first-ever load on this project — nothing to restore */ });
  }, [activeProject?.project_id]);
  void loaded_for_project_id;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const hasActiveSession = Array.from(sessions.values()).some(
    (s) => s.status === 'thinking' || s.status === 'awaiting_approval' || s.status === 'running_tool',
  );

  return (
    <div className="flex flex-col min-h-screen pb-[80px]">
      <StatusBar />

      {messages.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center p-6">
          <span className="material-symbols-outlined text-[48px] text-text-muted mb-4">chat</span>
          <p className="text-sm text-text-muted">
            Send a prompt to start.
            <br />
            Voice and image attachments supported.
          </p>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {messages.map((m) => (
            <MessageBubble key={m.id} message={m} />
          ))}
          <div ref={bottomRef} />
        </div>
      )}

      {/* InputBar + Stop — Stop replaces the send button when Claude is active */}
      <div className="px-3 pb-3">
        <InputBar isProcessing={hasActiveSession} onStop={() => sendStop()} />
      </div>
    </div>
  );
}
