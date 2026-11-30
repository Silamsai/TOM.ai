/**
 * tom.ai — Chat session management (localStorage)
 * Supports multiple chat sessions with auto-generated titles.
 */

const SESSIONS_KEY = 'tom_ai_sessions';
const CURRENT_KEY  = 'tom_ai_current_session';

const load = () => {
  try { return JSON.parse(localStorage.getItem(SESSIONS_KEY) || '[]'); }
  catch { return []; }
};
const SESSIONS_EVENT = 'tom:sessions-changed';

const save = (sessions) => {
  localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessions));
  // Let the sidebar re-render whenever titles or order change
  try { window.dispatchEvent(new Event(SESSIONS_EVENT)); } catch { /* non-browser */ }
};

/** Subscribe to session list changes. Returns an unsubscribe function. */
export const onSessionsChanged = (fn) => {
  window.addEventListener(SESSIONS_EVENT, fn);
  return () => window.removeEventListener(SESSIONS_EVENT, fn);
};

/** Short local title from the first message (used for guests and as a placeholder). */
export const quickTitle = (text) => {
  const clean = String(text || '')
    .replace(/^>\s*\*\*Replying to:\*\*.*(\n|$)/i, '')
    .replace(/```[\s\S]*?```/g, ' code ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[#*_`>~[\]()!]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return 'New Chat';
  const words = clean.split(' ').slice(0, 6).join(' ');
  const t = words.length > 40 ? `${words.slice(0, 40).trim()}…` : words;
  return t.charAt(0).toUpperCase() + t.slice(1);
};

export const getAllSessions  = () => [...load()].sort((a, b) => b.updatedAt - a.updatedAt);
export const getCurrentId    = () => localStorage.getItem(CURRENT_KEY);
export const setCurrentId    = (id) => localStorage.setItem(CURRENT_KEY, id);

export const getSession = (id) => load().find(s => s.id === id) || null;

export const createSession = (mode = 'standard') => {
  const id = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const session = { id, title: 'New Chat', messages: [], mode, createdAt: Date.now(), updatedAt: Date.now() };
  const sessions = load();
  sessions.push(session);
  save(sessions);
  setCurrentId(id);
  return session;
};

/** Return sessions matching the given mode (standard or personal) */
export const getSessionsByMode = (mode = 'standard') =>
  [...load()].filter(s => (s.mode || 'standard') === mode).sort((a, b) => b.updatedAt - a.updatedAt);

export const updateSessionTitle = (id, firstUserMessage) => {
  const title = quickTitle(firstUserMessage);
  const sessions = load().map(s => s.id === id ? { ...s, title } : s);
  save(sessions);
};

/** Set a title and bump the chat to the top of the history (logged-in chats). */
export const setSessionTitle = (id, title, { touch = true } = {}) => {
  const sessions = load();
  const now = Date.now();
  if (!sessions.some(s => s.id === id)) {
    sessions.push({ id, title: title || 'New Chat', messages: [], mode: 'standard', createdAt: now, updatedAt: now });
    save(sessions);
    return;
  }
  save(sessions.map(s => s.id === id
    ? { ...s, title: title || s.title, updatedAt: touch ? now : s.updatedAt }
    : s));
};

/**
 * Merge the server's conversation list (logged-in users) into local sessions,
 * so chats show their titles on every device.
 */
export const mergeServerSessions = (conversations = []) => {
  if (!Array.isArray(conversations) || conversations.length === 0) return;
  const sessions = load();
  const byId = new Map(sessions.map(s => [s.id, s]));
  for (const c of conversations) {
    const updatedAt = new Date(c.updatedAt).getTime() || Date.now();
    const createdAt = new Date(c.createdAt).getTime() || updatedAt;
    const local = byId.get(c.id);
    if (local) {
      byId.set(c.id, { ...local, title: c.title || local.title, updatedAt: Math.max(local.updatedAt || 0, updatedAt) });
    } else {
      byId.set(c.id, { id: c.id, title: c.title || 'New Chat', messages: [], mode: 'standard', createdAt, updatedAt });
    }
  }
  save([...byId.values()]);
};

export const renameSession = (id, newTitle) => {
  const sessions = load().map(s => s.id === id ? { ...s, title: newTitle } : s);
  save(sessions);
};

export const addMessage = (id, message) => {
  const sessions = load().map(s => {
    if (s.id !== id) return s;
    const messages = [...s.messages, message];
    return { ...s, messages, updatedAt: Date.now() };
  });
  save(sessions);
};

export const deleteSession = (id) => {
  const sessions = load().filter(s => s.id !== id);
  save(sessions);
  if (getCurrentId() === id) localStorage.removeItem(CURRENT_KEY);
};

export const clearAllSessions = () => {
  localStorage.removeItem(SESSIONS_KEY);
  localStorage.removeItem(CURRENT_KEY);
};

/** Get or create the current active session */
export const getOrCreateCurrentSession = () => {
  const currentId = getCurrentId();
  if (currentId) {
    const session = getSession(currentId);
    if (session) return session;
  }
  return createSession();
};
