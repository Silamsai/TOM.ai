import { useCallback, useEffect, useRef, useState } from 'react';
import { transcribeAudio } from '../services/api';
import { recordSpeech } from '../utils/voiceRecorder';
import { speak, stopSpeaking, toSpokenText } from '../utils/speech';

const LANGUAGE_KEY = 'tom_ai_voice_language';
const MAX_MISSES = 3;

export const VOICE_LANGUAGES = [
  { id: 'auto', label: 'Auto' },
  { id: 'en', label: 'English' },
  { id: 'te', label: 'Telugu' },
  { id: 'hi', label: 'Hindi' },
];

const toText = async (audio, language) => (await transcribeAudio(audio, language)).data.data.text;
const messageOf = (err) => err.response?.data?.message
  || (err.isAxiosError ? 'Could not reach the server. Check your connection and try again.' : err.message);

/**
 * Voice for the chat page.
 *  - Dictation: speak once and the words go into the text box.
 *  - Voice mode: a hands-free loop of listen → send → read the reply aloud → listen.
 *
 * @param {object} handlers
 * @param {(text: string) => void} handlers.onDictated
 * @param {(text: string) => Promise<{ speak?: string, error?: string, exit?: boolean }>} handlers.onSpoken
 */
export const useVoice = ({ onDictated, onSpoken }) => {
  const [dictation, setDictation] = useState('off'); // off | recording | transcribing
  const [phase, setPhase] = useState('off');         // off | listening | thinking | speaking | paused
  const [heard, setHeard] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [language, setLanguageState] = useState(() => localStorage.getItem(LANGUAGE_KEY) || 'auto');

  const handlers = useRef({});
  handlers.current = { onDictated, onSpoken };
  const languageRef = useRef(language);
  const recording = useRef(null);
  const run = useRef(0);       // a new number ends whatever was running before
  const reading = useRef(0);   // same, for the reply being read aloud
  const meter = useRef(null);  // element whose --level follows your voice

  const onLevel = useCallback((level) => meter.current?.style.setProperty('--level', level.toFixed(2)), []);

  const halt = useCallback(() => {
    run.current += 1;
    reading.current += 1;
    recording.current?.cancel();
    recording.current = null;
    stopSpeaking();
  }, []);

  useEffect(() => halt, [halt]);

  const setLanguage = (id) => {
    languageRef.current = id;
    setLanguageState(id);
    localStorage.setItem(LANGUAGE_KEY, id);
  };

  /* ── Dictation ── */
  const toggleDictation = async () => {
    if (dictation === 'transcribing') return;
    if (dictation === 'recording') { recording.current?.finish(); return; }

    halt();
    const id = run.current;
    const active = () => run.current === id;
    setError('');
    setDictation('recording');
    try {
      recording.current = recordSpeech({ silenceMs: 2500, idleMs: 10000, maxMs: 120000 });
      const audio = await recording.current.done;
      if (!active()) return;
      setDictation('transcribing');
      const text = audio ? await toText(audio, languageRef.current) : '';
      if (!active()) return;
      if (text) handlers.current.onDictated(text);
      else setError("I didn't hear anything. Check your microphone and try again.");
    } catch (err) {
      if (active()) setError(messageOf(err));
    } finally {
      if (active()) setDictation('off');
    }
  };

  /* ── Voice mode ── */
  const stopVoiceMode = useCallback(() => {
    halt();
    setPhase('off');
  }, [halt]);

  const startVoiceMode = async () => {
    halt();
    const id = run.current;
    const active = () => run.current === id;
    const pause = (message) => { setNote(message); setPhase('paused'); };
    setDictation('off');
    setError('');
    setHeard('');
    setNote('');

    let misses = 0;
    while (active()) {
      try {
        setPhase('listening');
        recording.current = recordSpeech({ onLevel });
        const audio = await recording.current.done;
        if (!active()) return;
        if (!audio) { pause('Paused. Tap the microphone when you want to talk.'); return; }

        setPhase('thinking');
        const text = await toText(audio, languageRef.current);
        if (!active()) return;
        if (!text) {
          misses += 1;
          if (misses >= MAX_MISSES) { pause("I couldn't make out any words. Tap the microphone to try again."); return; }
          setNote("I didn't catch that. Please say it again.");
          continue;
        }
        misses = 0;
        setHeard(text);
        setNote('');

        const result = await handlers.current.onSpoken(text);
        if (!active()) return;
        if (result.exit) { stopVoiceMode(); return; }
        if (result.error) { pause(result.error); return; }

        setPhase('speaking');
        reading.current += 1;
        const turn = reading.current;
        const { missing } = await speak(toSpokenText(result.speak), () => active() && reading.current === turn);
        if (!active()) return;
        if (missing) setNote(`This device has no ${missing} voice, so the reply is only on screen.`);
      } catch (err) {
        if (active()) pause(messageOf(err));
        return;
      }
    }
  };

  /** The round button: send now, interrupt the reply, or carry on after a pause. */
  const tapVoiceMode = () => {
    if (phase === 'listening') recording.current?.finish();
    else if (phase === 'speaking') { reading.current += 1; stopSpeaking(); }
    else if (phase === 'paused') startVoiceMode();
  };

  return {
    dictation, toggleDictation, error,
    phase, heard, note, meter, startVoiceMode, stopVoiceMode, tapVoiceMode,
    language, setLanguage,
  };
};
