import { useState, useRef } from 'react';
import { sendPrompt } from '../lib/ws-client';
import { useMessagesStore } from '../stores/messages';
import { useSessionStore } from '../stores/session';
import { createVoice, isVoiceSupported, type VoiceController } from '../lib/voice';
import { api } from '../lib/api';

interface InputBarProps {
  isProcessing?: boolean;  // when true, Show Stop instead of Send
  onStop?: () => void;
}

function downscaleImage(file: File, maxBytes = 4_000_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let { width, height } = img;
        const maxDim = 1600;
        if (Math.max(width, height) > maxDim) {
          const scale = maxDim / Math.max(width, height);
          width = Math.round(width * scale);
          height = Math.round(height * scale);
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) { reject(new Error('canvas 2d unavailable')); return; }
        ctx.drawImage(img, 0, 0, width, height);
        let quality = 0.85;
        let dataUrl = canvas.toDataURL('image/jpeg', quality);
        while (dataUrl.length > maxBytes * 1.34 && quality > 0.3) {
          quality -= 0.1;
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }
        resolve(dataUrl);
      };
      img.onerror = () => reject(new Error('image load failed'));
      img.src = reader.result as string;
    };
    reader.onerror = () => reject(new Error('FileReader failed'));
    reader.readAsDataURL(file);
  });
}

export function InputBar({ isProcessing, onStop }: InputBarProps) {
  const [text, setText] = useState('');
  const [recording, setRecording] = useState(false);
  const [attachedImage, setAttachedImage] = useState<string | null>(null);
  const voiceRef = useRef<VoiceController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const appendMessage = useMessagesStore((s) => s.append);

  const send = () => {
    const t = text.trim();
    if (!t && !attachedImage) return;
    const messageText = t || '(image attached)';

    appendMessage({
      id: `user_${Date.now()}`,
      kind: 'user',
      text: messageText,
      timestamp: new Date().toISOString(),
    });

    // Fire-and-forget persistence to /api/messages so the conversation survives
    // a reload/relaunch. Failure logs a console warning but never blocks send.
    const projectId = useSessionStore.getState().activeProject?.project_id;
    if (projectId) {
      api.post('/api/messages', {
        project_id: projectId,
        kind: 'user',
        text: messageText,
      }).catch((err) => console.warn('persist user message failed:', err));
    }

    sendPrompt(t || '(image)');
    setText('');
    setAttachedImage(null);
  };

  const toggleVoice = () => {
    if (recording) {
      voiceRef.current?.stop();
      setRecording(false);
      return;
    }
    if (!isVoiceSupported) {
      alert('Voice input unavailable on this browser — use your keyboard.');
      return;
    }
    voiceRef.current = createVoice(
      (transcript) => setText(transcript),
      (msg) => { console.warn('Voice error:', msg); setRecording(false); },
    );
    voiceRef.current?.start();
    setRecording(true);
  };

  const handleImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await downscaleImage(file);
      setAttachedImage(dataUrl);
    } catch (err) {
      console.error('Image processing failed:', err);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div>
      {attachedImage && (
        <div className="relative inline-block mb-1 ml-2">
          <img src={attachedImage} alt="attachment" className="h-16 w-16 object-cover rounded-md" />
          <button type="button" onClick={() => setAttachedImage(null)}
            className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-surface-3 border border-border-default flex items-center justify-center">
            <span className="material-symbols-outlined text-[12px]">close</span>
          </button>
        </div>
      )}
      <div className="flex items-center gap-1.5 bg-surface-2 border border-border-default rounded-full px-2 py-1">
        <button type="button" onClick={toggleVoice}
          className={`w-8 h-8 rounded-full flex items-center justify-center ${recording ? 'bg-danger text-white' : 'text-text-secondary'}`}>
          <span className={`material-symbols-outlined text-xl ${recording ? 'filled' : ''}`}>mic</span>
        </button>
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
          placeholder={recording ? 'Listening…' : isProcessing ? 'Claude is thinking…' : 'Type a message…'}
          disabled={isProcessing}
          className="flex-1 bg-transparent text-sm text-text-primary placeholder:text-text-muted outline-none px-1 py-1.5 disabled:opacity-50"
        />
        <button type="button" onClick={() => fileInputRef.current?.click()}
          className="w-8 h-8 rounded-full flex items-center justify-center text-text-secondary">
          <span className="material-symbols-outlined text-xl">image</span>
        </button>
        <input ref={fileInputRef} type="file" accept="image/*" capture="environment"
          className="hidden" onChange={handleImage} />

        {/* Stop button replaces Send when Claude is active — just like Claude Code */}
        {isProcessing ? (
          <button type="button" onClick={onStop}
            className="w-8 h-8 rounded-full flex items-center justify-center bg-danger text-white">
            <span className="material-symbols-outlined text-lg">stop</span>
          </button>
        ) : (
          <button type="button" onClick={send}
            className="w-8 h-8 rounded-full flex items-center justify-center bg-accent-500 text-[color:var(--text-on-accent)]">
            <span className="material-symbols-outlined text-lg">arrow_upward</span>
          </button>
        )}
      </div>
    </div>
  );
}
