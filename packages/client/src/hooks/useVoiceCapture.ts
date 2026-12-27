import { useCallback, useEffect, useRef, useState } from 'react';

interface SpeechInput {
  start(): void;
  abort(): void;
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
}

const platform = globalThis as typeof globalThis & {
  SpeechRecognition?: new () => SpeechInput;
  webkitSpeechRecognition?: new () => SpeechInput;
};

const unavailable = 'Voice input unavailable. Type your search instead.';
const silent = 'No speech detected. Try speaking again.';

/** Only the first result or error belongs to this utterance. A late callback after Cancel is inert. */
export function speechAttempt(input: SpeechInput, result: (text: string) => void, failed: (reason: string) => void) {
  let active = true;
  const finish = (callback: (value: string) => void, value: string) => {
    if (!active) return;
    active = false;
    callback(value);
  };
  input.onresult = event => {
    const text = Array.from(event.results, row => row[0]?.transcript ?? '').join(' ').trim();
    if (text) finish(result, text);
    else finish(failed, silent);
  };
  input.onerror = event => {
    if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
      finish(failed, 'Microphone access denied. You can type or allow microphone access in your browser.');
    } else finish(failed, event.error === 'no-speech' ? silent : unavailable);
  };
  input.onend = () => finish(failed, silent);
  return {
    start() {
      try { input.start(); }
      catch { finish(failed, unavailable); }
    },
    cancel() {
      if (!active) return;
      active = false;
      try { input.abort(); } catch { /* Some browsers already ended capture. */ }
    },
  };
}

export function useVoiceCapture(suspended = false) {
  const Engine = platform.SpeechRecognition ?? platform.webkitSpeechRecognition;
  const active = useRef<ReturnType<typeof speechAttempt> | null>(null);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');
  const cancel = useCallback(() => {
    active.current?.cancel();
    active.current = null;
    setListening(false);
  }, []);
  useEffect(() => {
    if (suspended) cancel();
  }, [cancel, suspended]);
  useEffect(() => {
    window.addEventListener('pagehide', cancel);
    return () => {
      window.removeEventListener('pagehide', cancel);
      active.current?.cancel();
      active.current = null;
    };
  }, [cancel]);

  const listen = (accept: (text: string) => void) => {
    if (!Engine || active.current || suspended) return;
    setError('');
    const finish = () => {
      active.current = null;
      setListening(false);
    };
    try {
      active.current = speechAttempt(new Engine(), text => { finish(); accept(text); }, reason => { finish(); setError(reason); });
      setListening(true);
      active.current.start();
    } catch {
      finish();
      setError(unavailable);
    }
  };

  return { supported: !!Engine, listening, error, listen, cancel };
}
