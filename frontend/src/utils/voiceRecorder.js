/**
 * Records one spoken message from the microphone and stops by itself when you go quiet.
 * A recording with no speech in it is never returned, so silence is not sent anywhere.
 */
const TICK_MS = 50;
const SPEECH_MS = 150;      // sound this long counts as speech, so clicks and taps do not
const RESTART_MS = 8000;    // drop the silence before speech this often
const TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

const MIC_ERRORS = {
  NotAllowedError: 'Microphone access is blocked. Allow the microphone for this site in your browser, then try again.',
  NotFoundError: 'No microphone was found. Connect one and try again.',
  NotReadableError: 'Your microphone is being used by another app. Close that app and try again.',
};

const clamp = (n, low, high) => Math.min(high, Math.max(low, n));

/**
 * @param {object} opts
 * @param {number} [opts.silenceMs] stop after this much quiet following speech
 * @param {number} [opts.idleMs] give up when nobody speaks for this long
 * @param {number} [opts.maxMs] longest message
 * @param {(level: number) => void} [opts.onLevel] loudness from 0 to 1
 * @returns {{ done: Promise<Blob|null>, finish: () => void, cancel: () => void }}
 *   done gives the audio, or null when nothing was said or it was cancelled
 */
export const recordSpeech = ({ silenceMs = 1400, idleMs = 30000, maxMs = 60000, onLevel } = {}) => {
  let cancelled = false;
  let finished = false;
  let wake = () => {};

  const listen = async () => {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      throw new Error('This browser cannot record audio here. Voice needs an up-to-date browser and a secure (https) page.');
    }

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (err) {
      throw new Error(MIC_ERRORS[err.name] || 'The microphone could not be started. Please try again.');
    }

    let context;
    let timer;
    let recorder;
    let chunks = [];

    const start = () => {
      const mine = [];
      chunks = mine;
      const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
      recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorder.ondataavailable = (e) => { if (e.data.size) mine.push(e.data); };
      recorder.start();
    };

    const stop = () => new Promise((resolve) => {
      if (recorder.state === 'inactive') return resolve();
      recorder.onstop = resolve;
      return recorder.stop();
    });

    try {
      if (cancelled || finished) return null;
      context = new (window.AudioContext || window.webkitAudioContext)();
      if (context.state === 'suspended') await context.resume();
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      context.createMediaStreamSource(stream).connect(analyser);
      const samples = new Float32Array(analyser.fftSize);

      start();
      let heard = false;

      await new Promise((resolve) => {
        wake = resolve;
        stream.getAudioTracks()[0].onended = resolve; // microphone unplugged
        if (cancelled || finished) { resolve(); return; }

        let last = performance.now();
        let openedAt = last;
        let recordedAt = last;
        let loudAt = last;
        let loudFor = 0;
        let floor = 0.005; // background noise, learned as we go

        timer = setInterval(() => {
          const now = performance.now();
          const passed = Math.min(now - last, 2 * TICK_MS);
          last = now;

          analyser.getFloatTimeDomainData(samples);
          const level = Math.sqrt(samples.reduce((sum, s) => sum + s * s, 0) / samples.length);
          floor = level < floor ? floor * 0.8 + level * 0.2 : floor * 1.004;
          const loud = level > clamp(floor * 3, 0.008, 0.05);
          if (onLevel) onLevel(clamp(level * 8, 0, 1));

          if (loud) {
            loudFor += passed;
            loudAt = now;
            if (!heard && loudFor >= SPEECH_MS) { heard = true; openedAt = now; }
          } else if (!heard && now - loudAt > 400) {
            loudFor = 0;
          }

          if (heard) {
            if (now - loudAt > silenceMs || now - openedAt > maxMs) resolve();
          } else if (now - openedAt > idleMs) {
            resolve();
          } else if (!loudFor && now - recordedAt > RESTART_MS) {
            recorder.ondataavailable = null;
            recorder.stop();
            start();
            recordedAt = now;
          }
        }, TICK_MS);
      });

      clearInterval(timer);
      await stop();
      if (cancelled || !heard || !chunks.length) return null;
      return new Blob(chunks, { type: recorder.mimeType || chunks[0].type });
    } finally {
      clearInterval(timer);
      stream.getTracks().forEach((t) => t.stop()); // turns the browser's microphone light off
      if (context) context.close().catch(() => {});
      if (onLevel) onLevel(0);
    }
  };

  return {
    done: listen(),
    finish: () => { finished = true; wake(); },
    cancel: () => { cancelled = true; wake(); },
  };
};
