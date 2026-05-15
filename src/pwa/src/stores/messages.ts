import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type MessageKind = 'user' | 'assistant' | 'system';

export interface Message {
  id: string;
  kind: MessageKind;
  text: string;
  is_streaming?: boolean;
  timestamp: string;
}

interface MessagesStore {
  messages: Message[];
  // The project_id the cached messages belong to. When the active project
  // changes, the store is wiped + reloaded via loadFromServer().
  loaded_for_project_id: string | null;
  append: (m: Message) => void;
  appendToStreaming: (id: string, text: string) => void;
  finalizeStreaming: (id: string) => void;
  clear: () => void;
  replace: (msgs: Message[], project_id: string | null) => void;
}

export const useMessagesStore = create<MessagesStore>()(
  persist(
    (set) => ({
      messages: [],
      loaded_for_project_id: null,
      append: (m) => set((state) => ({ messages: [...state.messages, m] })),
      appendToStreaming: (id, text) =>
        set((state) => ({
          messages: state.messages.map((m) => (m.id === id ? { ...m, text: m.text + text } : m)),
        })),
      finalizeStreaming: (id) =>
        set((state) => ({
          messages: state.messages.map((m) => (m.id === id ? { ...m, is_streaming: false } : m)),
        })),
      clear: () => set({ messages: [], loaded_for_project_id: null }),
      replace: (messages, project_id) => set({ messages, loaded_for_project_id: project_id }),
    }),
    {
      name: 'claude-remote-messages',
      // Only persist the conversation, not transient streaming flags
      partialize: (state) => ({
        messages: state.messages.map((m) => ({ ...m, is_streaming: false })),
        loaded_for_project_id: state.loaded_for_project_id,
      }),
    },
  ),
);
