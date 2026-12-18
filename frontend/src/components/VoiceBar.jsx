import React from 'react';
import { Mic, Square, Loader2, X } from 'lucide-react';
import { VOICE_LANGUAGES } from '../hooks/useVoice';
import '../styles/voice.css';

const PHASES = {
  listening: { title: 'Listening…', action: 'Send what I said', Icon: Mic },
  thinking: { title: 'Working on it…', action: 'Working on it', Icon: Loader2 },
  speaking: { title: 'Speaking…', action: 'Stop reading and listen', Icon: Square },
  paused: { title: 'Paused', action: 'Start listening', Icon: Mic },
};

/** Voice mode's controls. A slim bar, so the chat and its approval cards stay in reach. */
const VoiceBar = ({ voice }) => {
  const { title, action, Icon } = PHASES[voice.phase];
  const detail = voice.note
    || (voice.heard && `You said: “${voice.heard}”`)
    || 'Ask anything, or say “new chat”, “open tasks” or “stop”.';

  return (
    <div className={`voice-bar ${voice.phase}`} role="region" aria-label="Voice mode">
      <button
        type="button"
        ref={voice.meter}
        className="voice-orb"
        onClick={voice.tapVoiceMode}
        disabled={voice.phase === 'thinking'}
        title={action}
        aria-label={action}
      >
        <Icon size={18} />
      </button>
      <div className="voice-bar-text" aria-live="polite">
        <strong>{title}</strong>
        <span>{detail}</span>
      </div>
      <select
        className="voice-language"
        value={voice.language}
        onChange={(e) => voice.setLanguage(e.target.value)}
        aria-label="Language you speak"
      >
        {VOICE_LANGUAGES.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
      </select>
      <button type="button" className="voice-end" onClick={voice.stopVoiceMode} title="End voice mode" aria-label="End voice mode">
        <X size={16} />
      </button>
    </div>
  );
};

export default VoiceBar;
