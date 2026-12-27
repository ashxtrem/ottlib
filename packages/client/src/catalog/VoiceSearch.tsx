import { useVoiceCapture } from '../hooks/useVoiceCapture';
import { button } from './Cards';

export function VoiceSearch({ onText }: { onText: (text: string) => void }) {
  const voice = useVoiceCapture();
  if (!voice.supported) return null;
  return <div className="text-sm text-muted">
    <button type="button" className={button}
      onClick={() => voice.listening ? voice.cancel() : voice.listen(text => onText(text.slice(0, 128)))}>
      {voice.listening ? 'Cancel' : 'Voice search'}
    </button>
    <span role="status"> {voice.listening ? 'Listening…' : voice.error || 'Your browser may send speech to its recognition service.'}</span>
  </div>;
}
