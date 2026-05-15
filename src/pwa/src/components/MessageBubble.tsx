import type { Message } from '../stores/messages';

export function MessageBubble({ message }: { message: Message }) {
  const isUser = message.kind === 'user';
  const isSystem = message.kind === 'system';

  if (isSystem) {
    return (
      <div className="flex justify-center px-4 py-1">
        <div className="text-xs text-text-muted bg-surface-2 border border-border-subtle rounded-full px-3 py-1.5 text-center max-w-[90%]">
          {message.text}
        </div>
      </div>
    );
  }

  return (
    <div className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
      <div
        className={`max-w-[82%] px-3 py-2 rounded-2xl text-sm leading-snug ${
          isUser ? 'bg-surface-3' : 'bg-surface-2'
        }`}
      >
        {message.text}
        {message.is_streaming && (
          <span className="ml-1 inline-block w-1.5 h-1.5 rounded-full bg-[var(--status-thinking)] animate-pulse" />
        )}
      </div>
    </div>
  );
}
