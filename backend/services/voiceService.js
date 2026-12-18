/**
 * voiceService.js: turns a short voice recording into text with Groq's Whisper models.
 * The audio is passed straight through and never stored.
 */
const { getGroqKey } = require('./aiClient');

const TRANSCRIBE_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const LANGUAGES = ['en', 'te', 'hi'];

// Groq decides the format from the file name. Browsers record webm, mp4 (Safari) or ogg (Firefox).
const EXTENSIONS = {
  'audio/webm': 'webm',
  'video/webm': 'webm',
  'audio/mp4': 'mp4',
  'video/mp4': 'mp4',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/mpeg': 'mp3',
};

const userError = (status, message) => Object.assign(new Error(message), { status, userFacing: true });

/**
 * Given silence, Whisper invents a stock phrase ("Thank you.") whose end time lies
 * far past the end of the recording. Real speech ends inside it.
 */
const isInvented = (segment, duration) => segment.end > duration + 3 && segment.text.trim().length < 40;

/**
 * @param {{ buffer: Buffer, size: number, mimetype: string }} file
 * @param {string} [language] en, te or hi; anything else means detect it
 * @returns {Promise<string>} the spoken text, or '' when nothing was said
 */
const transcribe = async (file, language) => {
  const type = (file?.mimetype || '').split(';')[0].trim().toLowerCase();
  if (!file?.size) throw userError(400, 'No recording was received.');
  if (!EXTENSIONS[type]) throw userError(415, 'This recording format is not supported.');
  if (file.size > MAX_AUDIO_BYTES) throw userError(413, 'That recording is too long. Please try a shorter one.');

  const known = LANGUAGES.includes(language) ? language : null;
  const form = new FormData();
  form.append('file', new Blob([file.buffer], { type }), `voice.${EXTENSIONS[type]}`);
  // Turbo is the fastest; the full model is more accurate for Telugu and Hindi.
  form.append('model', known && known !== 'en' ? 'whisper-large-v3' : 'whisper-large-v3-turbo');
  form.append('response_format', 'verbose_json');
  form.append('temperature', '0');
  if (known) form.append('language', known);

  let res;
  try {
    res = await fetch(TRANSCRIBE_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${getGroqKey()}` },
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    console.error('[Voice] Groq request failed:', err.message);
    throw userError(502, 'Could not reach the speech service. Please try again.');
  }

  if (!res.ok) {
    console.error(`[Voice] Groq error ${res.status}:`, (await res.text()).slice(0, 300));
    if (res.status === 429) throw userError(429, 'The speech service is busy. Please try again in a minute.');
    if (res.status === 400) throw userError(400, 'That recording could not be read. Please try again.');
    throw userError(502, 'The speech service had a problem. Please try again.');
  }

  const data = await res.json();
  if (!Array.isArray(data.segments)) return (data.text || '').trim();
  return data.segments
    .filter((s) => !isInvented(s, data.duration))
    .map((s) => s.text)
    .join('')
    .trim();
};

module.exports = { transcribe };
