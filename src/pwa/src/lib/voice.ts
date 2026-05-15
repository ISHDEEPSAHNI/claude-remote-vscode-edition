/**
 * Web Speech API wrapper for voice-to-text input.
 * Specs: feature-spec.md Story 2.2
 */

type SpeechRecognitionEvent = { results: { 0: { transcript: string }; isFinal: boolean }[] };

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}

const SR =
  (typeof window !== 'undefined' &&
    ((window as unknown as { SpeechRecognition?: new () => SpeechRecognitionInstance }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionInstance })
        .webkitSpeechRecognition)) ||
  null;

export const isVoiceSupported = SR !== null;

export interface VoiceController {
  start: () => void;
  stop: () => void;
  isRecording: () => boolean;
}

export function createVoice(
  onTranscript: (text: string, final: boolean) => void,
  onError: (msg: string) => void,
): VoiceController | null {
  if (!SR) return null;
  const rec: SpeechRecognitionInstance = new SR();
  rec.continuous = false;
  rec.interimResults = true;
  rec.lang = 'en-US';
  let recording = false;

  rec.onresult = (e) => {
    let transcript = '';
    let isFinal = false;
    for (let i = 0; i < e.results.length; i++) {
      const r = e.results[i];
      if (!r) continue;
      transcript += r[0].transcript;
      if (r.isFinal) isFinal = true;
    }
    onTranscript(transcript, isFinal);
  };
  rec.onerror = (e) => onError(e.error);
  rec.onend = () => {
    recording = false;
  };

  return {
    start: () => {
      try {
        rec.start();
        recording = true;
      } catch (err) {
        onError((err as Error).message);
      }
    },
    stop: () => {
      try {
        rec.stop();
      } catch {
        /* ignore */
      }
      recording = false;
    },
    isRecording: () => recording,
  };
}
