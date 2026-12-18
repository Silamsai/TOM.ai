import axios from 'axios';
import { getToken, clearAll } from '../utils/storage';

const normalizeBaseUrl = (value) => value.replace(/\/+$/, '');
const API_BASE_URL = normalizeBaseUrl(process.env.REACT_APP_API_URL || '/api');
const GOOGLE_CALLBACK_URL =
  process.env.REACT_APP_GOOGLE_CONNECT_REDIRECT_URI ||
  process.env.REACT_APP_GOOGLE_REDIRECT_URI ||
  `${window.location.origin}/auth/google/callback`;

console.log('[TOM.AI] API URL:', API_BASE_URL);

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 60000,
  headers: { 'Content-Type': 'application/json' },
});

// ---- Request interceptor: attach JWT --------------------------------
api.interceptors.request.use(
  (config) => {
    const token = getToken();
    if (token) config.headers.Authorization = `Bearer ${token}`;
    return config;
  },
  (error) => Promise.reject(error)
);

// ---- Response interceptor: normalize errors + handle 401 -----------
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status;
    const serverMessage = error.response?.data?.message;
    if (status === 401) {
      clearAll();
      window.location.href = '/login';
    }
    if (status === 429) {
      error.userMessage = serverMessage || 'Too many requests. Please wait a moment.';
    } else if (serverMessage) {
      error.userMessage = serverMessage;
    } else if (!error.response) {
      error.userMessage = 'Network error. Check your connection and try again.';
    } else {
      error.userMessage = 'Something went wrong. Please try again.';
    }
    return Promise.reject(error);
  }
);

// ============================================================
// AUTH
// ============================================================
export const signupSendOTP = (email) =>
  api.post('/auth/signup-send-otp', { email });

export const signupVerifyOTP = (data) =>
  api.post('/auth/signup-verify-otp', data);

export const login = (email, password) =>
  api.post('/auth/login', { email, password });

export const forgotPassword = (email) =>
  api.post('/auth/forgot-password', { email });

export const verifyResetOTP = (email, otp) =>
  api.post('/auth/verify-reset-otp', { email, otp });

export const resetPassword = (email, otp, newPassword) =>
  api.post('/auth/reset-password', { email, otp, newPassword });

export const logout = () => clearAll();

// ============================================================
// GOOGLE OAUTH
// ============================================================
export const getGoogleAuthUrl = () =>
  api.get('/auth/google/url');

export const getGmailAuthUrl = () =>
  api.get('/auth/google/gmail-url');

export const exchangeGoogleCode = (code) =>
  api.post('/auth/google/callback', { code });

// ============================================================
// GOOGLE CONNECT (Integration OAuth — separate from sign-in)
// ============================================================
export const getGoogleConnectUrl = () =>
  api.get('/oauth/google/connect-url', { params: { redirectUri: GOOGLE_CALLBACK_URL } });

export const connectGoogleCallback = (code) =>
  api.post('/oauth/google/connect-callback', { code, redirectUri: GOOGLE_CALLBACK_URL });

export const getUserIntegrations = () =>
  api.get('/user/access');

// ============================================================
// CHAT
// ============================================================
export const sendChatMessage = (message, attachments = [], conversationId = null, model = 'openai/gpt-oss-120b', mode = 'standard') =>
  api.post('/chat/message', { message, attachments, conversationId, model, mode });

export const getChatHistory = (conversationId = null) =>
  api.get('/chat/history', { params: { conversationId } });

export const deleteChatConversation = (conversationId) =>
  api.delete(`/chat/conversation/${conversationId}`);

/** Sidebar history: [{ id, title, createdAt, updatedAt }] newest first */
export const getChatConversations = () => api.get('/chat/conversations');

export const renameChatConversation = (conversationId, title) =>
  api.patch(`/chat/conversation/${conversationId}/title`, { title });

// ============================================================
// TASKS
// ============================================================
export const createTask = (data) =>
  api.post('/tasks/create', data);

export const getTasks = (params = {}) =>
  api.get('/tasks/list', { params });

export const getTask = (id) =>
  api.get(`/tasks/${id}`);

export const updateTask = (id, data) =>
  api.put(`/tasks/update/${id}`, data);

export const completeTask = (id) =>
  api.put(`/tasks/complete/${id}`);

export const deleteTask = (id) =>
  api.delete(`/tasks/delete/${id}`);

// ============================================================
// REMINDERS
// ============================================================
export const createReminder = (data) =>
  api.post('/reminders/create', data);

export const getReminders = () =>
  api.get('/reminders/list');

export const deleteReminder = (id) =>
  api.delete(`/reminders/delete/${id}`);

// ============================================================
// GMAIL
// ============================================================
export const fetchGmailEmails = (query = '', max = 10) =>
  api.get('/gmail/emails', { params: { q: query, max } });

/** Drafts written by the AI. content = { to, cc, subject, body } exactly as shown to the user */
export const sendEmailDraft = (id, content) => api.post(`/gmail/drafts/${id}/send`, content);

export const updateEmailDraft = (id, content) => api.patch(`/gmail/drafts/${id}`, content);

export const cancelEmailDraft = (id) => api.post(`/gmail/drafts/${id}/cancel`);

// ============================================================
// ADMIN / MCP
// ============================================================
export const getPublicMcps = () =>
  api.get('/admin/mcps-public');

// ============================================================
// USER / SETTINGS
// ============================================================
export const getCurrentUser = () => api.get('/user/me');

export const updateProfile = (data) => api.patch('/user/profile', data);

export const getUserAccess = () => api.get('/user/access');

export const getUserStorage = () => api.get('/user/storage');

export const clearServerChatHistory = () => api.delete('/user/chat-history');

export const revokeGmailAccess = () => api.post('/oauth/revoke/gmail');

export const revokeCalendarAccess = () => api.post('/oauth/revoke/calendar');

export const revokeTasksAccess = () => api.post('/oauth/revoke/tasks');

export const revokeAllGoogle = () => api.post('/oauth/revoke/all-google');

export const revokeDriveAccess = () => api.post('/oauth/revoke/drive');

// ============================================================
// THIRD-PARTY CONNECTORS (GitHub, Notion, Slack)
// ============================================================
export const CONNECTOR_CALLBACK_URL = `${window.location.origin}/connect/callback`;

export const getConnectorStatus = () => api.get('/connectors/status');

export const getConnectorConnectUrl = (id) =>
  api.get(`/connectors/${id}/connect-url`, { params: { redirectUri: CONNECTOR_CALLBACK_URL } });

export const completeConnectorCallback = (id, code, state) =>
  api.post(`/connectors/${id}/callback`, { code, state, redirectUri: CONNECTOR_CALLBACK_URL });

export const disconnectConnector = (id) => api.post(`/connectors/${id}/disconnect`);

/** Code changes prepared by the AI. text = { title, description } of the pull request */
export const approveGithubChange = (id, text) => api.post(`/github/changes/${id}/approve`, text);

export const updateGithubChange = (id, text) => api.patch(`/github/changes/${id}`, text);

export const cancelGithubChange = (id) => api.post(`/github/changes/${id}/cancel`);

// ============================================================
// RAG — Personal Knowledge Base
// ============================================================

/**
 * Upload a document (PDF, TXT, MD) to the user's personal RAG pipeline.
 * formData must have a field called 'file'.
 */
export const uploadRagDocument = (formData) =>
  api.post('/rag/upload', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 120000, // 2 min — indexing takes time for large docs
  });

/** Turn a voice recording into text. language: auto | en | te | hi */
export const transcribeAudio = (audio, language) => {
  const form = new FormData();
  form.append('file', audio, 'voice');
  form.append('language', language);
  return api.post('/voice/transcribe', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 45000,
  });
};

/** List all documents the user has uploaded to their knowledge base. */
export const getRagDocuments = () => api.get('/rag/documents');

/** Delete a document and all its indexed vector chunks. */
export const deleteRagDocument = (id) => api.delete(`/rag/documents/${id}`);

// ============================================================
// IMAGE GENERATION
// ============================================================

/**
 * Generate an image from a text prompt.
 * Returns raw image bytes (arraybuffer).
 */
export const generateImage = (data) =>
  api.post('/image/generate', data, { responseType: 'arraybuffer', timeout: 120000 });

/** Get available image models, styles, and aspect ratios. */
export const getImageModels = () => api.get('/image/models');

export default api;
