/** Reads replies aloud with the voices installed on the user's device. */
const MAX_SPOKEN = 700;   // longer replies are cut here; the full text is on screen
const MAX_CHUNK = 200;    // some browsers go silent partway through long passages

const LANGUAGE_NAMES = { en: 'English', te: 'Telugu', hi: 'Hindi' };

const detectLanguage = (text) => {
  const count = (re) => (text.match(re) || []).length;
  const telugu = count(/[\u0C00-\u0C7F]/g);
  const hindi = count(/[\u0900-\u097F]/g);
  if (Math.max(telugu, hindi) < count(/[a-z]/gi) / 2 || telugu + hindi === 0) return 'en';
  return telugu >= hindi ? 'te' : 'hi';
};

/** Markdown reads badly aloud: drop code, tables, links, symbols and emoji, and keep the words. */
export const toSpokenText = (markdown) => {
  const full = (markdown || '')
    .replace(/```[\s\S]*?(```|$)/g, '\n')
    .replace(/^\s*\|.*$/gm, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'link')
    .replace(/<[^>\n]+>/g, ' ')
    .replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/^\s*[-*_]{3,}\s*$/gm, '')
    .replace(/[*`~]|__/g, '')
    .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '')
    .split('\n').map((l) => l.trim()).filter(Boolean)
    .map((l) => (/[.!?:;,।]$/.test(l) ? l : `${l}.`))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (full.length <= MAX_SPOKEN) return full;
  const cut = full.slice(0, MAX_SPOKEN);
  const end = Math.max(...['. ', '! ', '? ', '। '].map((s) => cut.lastIndexOf(s)));
  const kept = end > MAX_SPOKEN / 3 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}.`;
  return detectLanguage(kept) === 'en' ? `${kept} The rest is on your screen.` : kept;
};

const toChunks = (text) => {
  const chunks = [''];
  for (const word of text.split(' ')) {
    const current = chunks[chunks.length - 1];
    const sentenceEnded = /[.!?।]$/.test(current) && current.length > 60;
    if (current && (sentenceEnded || current.length + word.length > MAX_CHUNK)) chunks.push(word);
    else chunks[chunks.length - 1] = current ? `${current} ${word}` : word;
  }
  return chunks.filter(Boolean);
};

/** Voices load a moment after the page does. */
const loadVoices = () => new Promise((resolve) => {
  const synth = window.speechSynthesis;
  const ready = synth.getVoices();
  if (ready.length) { resolve(ready); return; }
  const finish = () => {
    clearTimeout(timer);
    synth.removeEventListener('voiceschanged', finish);
    resolve(synth.getVoices());
  };
  const timer = setTimeout(finish, 1500);
  synth.addEventListener('voiceschanged', finish);
});

const pickVoice = (voices, language) => {
  const matches = voices.filter((v) => v.lang.toLowerCase().startsWith(language));
  return matches.find((v) => /[-_]in$/i.test(v.lang)) || matches.find((v) => v.default) || matches[0];
};

export const stopSpeaking = () => window.speechSynthesis?.cancel();

/**
 * Speaks the text and resolves when it ends or is stopped.
 * @param {() => boolean} isActive checked between sentences; false stops early
 * @returns {Promise<{ missing?: string }>} missing names the language that has no voice on this device
 */
export const speak = async (text, isActive) => {
  const synth = window.speechSynthesis;
  const language = detectLanguage(text);
  if (!text) return {};
  const voice = synth && pickVoice(await loadVoices(), language);
  if (!voice) return { missing: LANGUAGE_NAMES[language] };

  for (const chunk of toChunks(text)) {
    if (!isActive()) return {};
    // eslint-disable-next-line no-loop-func
    await new Promise((resolve) => {
      const utterance = new SpeechSynthesisUtterance(chunk);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      // Browsers sometimes never report the end, so do not wait for ever
      const timer = setTimeout(() => { synth.cancel(); resolve(); }, 6000 + chunk.length * 150);
      const finish = () => { clearTimeout(timer); resolve(); };
      utterance.onend = finish;
      utterance.onerror = finish;
      window.__tomUtterance = utterance; // without a reference, Chrome can discard it before onend
      synth.speak(utterance);
    });
  }
  return {};
};
