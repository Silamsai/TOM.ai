const express = require('../config/expressCompat');
const router = express.Router();
const fs = require('node:fs');
const path = require('node:path');
const jwt = require('jsonwebtoken');

const getAdminUsername = () => (process.env.ADMIN_USERNAME || 'admin@tomai.com').toLowerCase().trim();
const getAdminPassword = () => (process.env.ADMIN_PASSWORD || '').trim();
const getAdminSecret = () => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is not configured');
  }
  return `${secret}-admin`;
};

// All known providers catalogue — never changes
const ALL_PROVIDERS = [
  {
    id: 'groq',
    name: 'Groq',
    icon: 'zap',
    color: '#f55036',
    models: [
      { id: 'openai/gpt-oss-120b', name: 'GPT-OSS 120B (Groq)', shortName: 'OSS 120B', desc: 'Smart, fast reasoning & tool use', icon: 'brain' },
      { id: 'openai/gpt-oss-20b', name: 'GPT-OSS 20B (Groq)', shortName: 'OSS 20B', desc: 'Ultra-fast everyday answers', icon: 'zap' },
      { id: 'qwen/qwen3.8-27b', name: 'Qwen 3.8 27B (Groq)', shortName: 'Qwen 3.8', desc: 'Strong multilingual & coding model', icon: 'sparkles' },
    ],
  },
  {
    id: 'openai',
    name: 'OpenAI',
    icon: 'bot',
    color: '#10b981',
    models: [
      { id: 'gpt-4o', name: 'GPT-4o', shortName: 'GPT-4o', desc: 'OpenAI flagship language & vision model', icon: 'bot' },
      { id: 'gpt-4o-mini', name: 'GPT-4o mini', shortName: 'GPT-4o mini', desc: 'Fast, lightweight & highly capable', icon: 'gem' },
      { id: 'gpt-3.5-turbo', name: 'GPT-3.5 Turbo', shortName: 'GPT-3.5', desc: 'Quick & cost-efficient', icon: 'zap' },
    ],
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    icon: 'pen',
    color: '#f59e0b',
    models: [
      { id: 'claude-3-5-sonnet-20241022', name: 'Claude 3.5 Sonnet', shortName: 'Sonnet 3.5', desc: 'Anthropic state-of-the-art precision & writing', icon: 'pen' },
      { id: 'claude-3-haiku-20240307', name: 'Claude 3 Haiku', shortName: 'Haiku 3', desc: 'Fast & cost-efficient Claude', icon: 'leaf' },
    ],
  },
];

const DEFAULT_CONFIG = {
  mcps: [
    { id: 'gmail', name: 'Gmail', desc: 'Read emails & draft replies', icon: '', apiKey: '', connectionString: 'https://gmail.googleapis.com' },
    { id: 'calendar', name: 'Google Calendar', desc: 'Read & create calendar events', icon: '', apiKey: '', connectionString: 'https://www.googleapis.com/calendar/v3' },
    { id: 'drive', name: 'Google Drive', desc: 'Access files & documents', icon: '', apiKey: '', connectionString: 'https://www.googleapis.com/drive/v3' },
    { id: 'notion', name: 'Notion', desc: 'Read & write Notion pages', icon: '', apiKey: '', connectionString: 'https://api.notion.com/v1' },
    { id: 'slack', name: 'Slack', desc: 'Send & read messages', icon: '', apiKey: '', connectionString: 'https://slack.com/api' },
    { id: 'github', name: 'GitHub', desc: 'Access repos & issues', icon: '', apiKey: '', connectionString: 'https://api.github.com' },
  ],
  ai: {
    provider: 'groq',
    model: 'openai/gpt-oss-120b',
    // apiKeys: { providerId: 'actual-key' } — only providers with a key here are active
    apiKeys: {},
    icons: {},
  },
  rag: { enabled: false, source: '', chunkSize: 1000, overlap: 200 },
  profile: { adminName: 'Admin', adminEmail: '', appName: 'TOM.AI' },
};

let configCache = null;

const readConfig = async () => {
  if (configCache) return configCache;
  try {
    const db = await require('../config/dbCompat').getDB(process.env);
    const col = db.collection('configs');
    const doc = await col.findOne({ _id: 'admin-config' });

    if (doc) {
      let aiMerged = { ...DEFAULT_CONFIG.ai, ...doc.ai };
      if (!aiMerged.apiKeys) aiMerged.apiKeys = {};
      if (!aiMerged.icons) aiMerged.icons = {};
      if (doc.ai && doc.ai.apiKey && !aiMerged.apiKeys[aiMerged.provider]) {
        aiMerged.apiKeys[aiMerged.provider] = doc.ai.apiKey;
      }

      let modified = false;
      if (doc.ai && doc.ai.hasOwnProperty('apiKey')) {
        delete aiMerged.apiKey;
        modified = true;
      }

      if (!aiMerged.apiKeys.groq && process.env.GROQ_API_KEY) {
        aiMerged.apiKeys.groq = process.env.GROQ_API_KEY;
        modified = true;
      }

      configCache = {
        ...DEFAULT_CONFIG,
        ...doc,
        ai: aiMerged,
        rag: { ...DEFAULT_CONFIG.rag, ...doc.rag },
        profile: { ...DEFAULT_CONFIG.profile, ...doc.profile },
      };

      if (modified) {
        await writeConfig(configCache);
      }

      applyApiKeysToEnv(configCache.ai);
      return configCache;
    }
  } catch (e) {
    console.error('[admin] config db read error:', e.message);
  }

  let aiMerged = { ...DEFAULT_CONFIG.ai };
  if (process.env.GROQ_API_KEY) {
    aiMerged.apiKeys = { groq: process.env.GROQ_API_KEY };
  }
  configCache = { ...DEFAULT_CONFIG, ai: aiMerged };

  try {
    const db = await require('../config/dbCompat').getDB(process.env);
    const col = db.collection('configs');
    await col.updateOne({ _id: 'admin-config' }, { $set: configCache }, { upsert: true });
  } catch (e) {
    console.error('[admin] config db write error on startup:', e.message);
  }

  applyApiKeysToEnv(configCache.ai);
  return configCache;
};

const writeConfig = async (cfg) => {
  configCache = cfg;
  try {
    const db = await require('../config/dbCompat').getDB(process.env);
    const col = db.collection('configs');
    await col.updateOne({ _id: 'admin-config' }, { $set: cfg }, { upsert: true });
  } catch (e) {
    console.error('[admin] config db write error:', e.message);
  }
};

const applyApiKeysToEnv = (ai) => {
  const keys = ai.apiKeys || {};
  if (keys.groq && !process.env.GROQ_API_KEY) process.env.GROQ_API_KEY = keys.groq;
  if (keys.openai && !process.env.OPENAI_API_KEY) process.env.OPENAI_API_KEY = keys.openai;
  if (keys.anthropic && !process.env.ANTHROPIC_API_KEY) process.env.ANTHROPIC_API_KEY = keys.anthropic;
};

const mask = (str) => str ? '•'.repeat(Math.min(str.length, 24)) : '';

/* ── Auth middleware ─────────────────────────────────────────── */
const adminAuth = (req, res, next) => {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return res.status(401).json({ success: false, message: 'Unauthorized' });
  try { jwt.verify(auth.slice(7), getAdminSecret()); next(); }
  catch { res.status(401).json({ success: false, message: 'Invalid or expired token' }); }
};

/* ── Public endpoints ────────────────────────────────────────── */

// POST /api/admin/login
router.post('/login', (req, res) => {
  const { username, password } = req.body || {};
  const uClean = (username || '').trim().toLowerCase();
  const pClean = (password || '').trim();
  const expectedU = getAdminUsername();
  const expectedP = getAdminPassword();

  if (!expectedP) {
    return res.status(503).json({
      success: false,
      message: 'Admin login is disabled until ADMIN_PASSWORD is configured on the backend.'
    });
  }

  if (uClean === expectedU && pClean === expectedP) {
    try {
      const token = jwt.sign({ role: 'admin', username: uClean }, getAdminSecret(), { expiresIn: '7d' });
      return res.json({ success: true, token });
    } catch (err) {
      return res.status(503).json({ success: false, message: 'Server auth is misconfigured.' });
    }
  }
  res.status(401).json({ success: false, message: 'Invalid admin credentials' });
});

// GET /api/admin/mcps-public  — used by ChatSidebar (no auth needed)
router.get('/mcps-public', async (_req, res) => {
  const cfg = await readConfig();
  const safe = (cfg.mcps || []).map(({ id, name, desc, icon }) => ({ id, name, desc, icon }));
  res.json({ success: true, data: safe });
});

// GET /api/admin/ai-models-public — returns only providers that have a configured API key
// Used by the Chat page to populate the model dropdown dynamically
router.get('/ai-models-public', async (_req, res) => {
  const cfg = await readConfig();
  const keys = cfg.ai.apiKeys || {};
  // Only return providers that have an API key set
  const available = ALL_PROVIDERS
    .filter(p => !!keys[p.id])
    .map(p => ({
      id: p.id,
      name: p.name,
      icon: (cfg.ai.icons && cfg.ai.icons[p.id]) || p.icon,
      color: p.color,
      models: p.models
    }));
  res.json({ success: true, data: available, activeProvider: cfg.ai.provider, activeModel: cfg.ai.model });
});

// GET /api/admin/ai-providers-catalogue — full catalogue for admin UI (no auth needed for list)
router.get('/ai-providers-catalogue', (_req, res) => {
  res.json({ success: true, data: ALL_PROVIDERS });
});

/* ── Protected endpoints ─────────────────────────────────────── */
router.use(adminAuth);

// GET /api/admin/config
router.get('/config', async (_req, res) => {
  const cfg = await readConfig();
  res.json({
    success: true,
    data: {
      ...cfg,
      ai: { ...cfg.ai, apiKey: mask(cfg.ai.apiKey) },
      mcps: cfg.mcps.map(m => ({ ...m, apiKey: mask(m.apiKey) })),
    }
  });
});

/* ── MCPs ─────────────────────────── */
router.get('/mcps', async (_req, res) => {
  const cfg = await readConfig();
  res.json({ success: true, data: cfg.mcps.map(m => ({ ...m, apiKey: mask(m.apiKey) })) });
});

router.post('/mcps', async (req, res) => {
  const { name, desc = '', icon = '', apiKey = '', connectionString = '' } = req.body || {};
  if (!name) return res.status(400).json({ success: false, message: 'Name is required' });
  const cfg = await readConfig();
  const id = name.toLowerCase().replace(/\s+/g, '-') + '-' + Date.now();
  cfg.mcps.push({ id, name, desc, icon, apiKey, connectionString });
  await writeConfig(cfg);
  res.json({ success: true, data: cfg.mcps.map(m => ({ ...m, apiKey: mask(m.apiKey) })) });
});

router.put('/mcps/:id', async (req, res) => {
  const cfg = await readConfig();
  const idx = cfg.mcps.findIndex(m => m.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false, message: 'MCP not found' });
  const upd = { ...cfg.mcps[idx], ...req.body };
  if (req.body.apiKey && req.body.apiKey.includes('•')) upd.apiKey = cfg.mcps[idx].apiKey; // keep original if masked
  cfg.mcps[idx] = upd;
  await writeConfig(cfg);
  res.json({ success: true, data: { ...cfg.mcps[idx], apiKey: mask(cfg.mcps[idx].apiKey) } });
});

router.delete('/mcps/:id', async (req, res) => {
  const cfg = await readConfig();
  cfg.mcps = cfg.mcps.filter(m => m.id !== req.params.id);
  await writeConfig(cfg);
  res.json({ success: true, data: cfg.mcps.map(m => ({ ...m, apiKey: mask(m.apiKey) })) });
});

/* ── AI ───────────────────────────── */
router.get('/ai', async (_req, res) => {
  const cfg = await readConfig();

  // Merge custom icons to ALL_PROVIDERS
  const mergedProviders = ALL_PROVIDERS.map(p => ({
    ...p,
    icon: (cfg.ai.icons && cfg.ai.icons[p.id]) || p.icon
  }));

  // Mask all stored keys before sending to client
  const maskedKeys = {};
  Object.entries(cfg.ai.apiKeys || {}).forEach(([k, v]) => { maskedKeys[k] = mask(v); });
  res.json({ success: true, data: { ...cfg.ai, apiKeys: maskedKeys, allProviders: mergedProviders } });
});

// PUT /api/admin/ai — update active provider/model/icons
router.put('/ai', async (req, res) => {
  const cfg = await readConfig();
  const { provider, model, icons } = req.body || {};
  if (provider) cfg.ai.provider = provider;
  if (model) cfg.ai.model = model;
  if (icons) {
    if (!cfg.ai.icons) cfg.ai.icons = {};
    cfg.ai.icons = { ...cfg.ai.icons, ...icons };
  }
  await writeConfig(cfg);

  // Merge custom icons to ALL_PROVIDERS
  const mergedProviders = ALL_PROVIDERS.map(p => ({
    ...p,
    icon: (cfg.ai.icons && cfg.ai.icons[p.id]) || p.icon
  }));

  const maskedKeys = {};
  Object.entries(cfg.ai.apiKeys || {}).forEach(([k, v]) => { maskedKeys[k] = mask(v); });
  res.json({ success: true, data: { ...cfg.ai, apiKeys: maskedKeys, allProviders: mergedProviders } });
});

// POST /api/admin/ai/keys — add or update a provider API key
router.post('/ai/keys', async (req, res) => {
  const { providerId, apiKey, model } = req.body || {};
  if (!providerId) return res.status(400).json({ success: false, message: 'providerId is required' });
  if (!apiKey || apiKey.includes('•')) return res.status(400).json({ success: false, message: 'A valid API key is required' });
  const provider = ALL_PROVIDERS.find(p => p.id === providerId);
  if (!provider) return res.status(400).json({ success: false, message: 'Unknown provider' });
  const cfg = await readConfig();
  if (!cfg.ai.apiKeys) cfg.ai.apiKeys = {};
  cfg.ai.apiKeys[providerId] = apiKey;
  // If a default model is provided, use it; otherwise use the first model of the provider
  if (model) cfg.ai.model = model;
  if (!cfg.ai.model && provider.models.length) cfg.ai.model = provider.models[0].id;
  await writeConfig(cfg);
  applyApiKeysToEnv(cfg.ai);

  // Merge custom icons to ALL_PROVIDERS
  const mergedProviders = ALL_PROVIDERS.map(p => ({
    ...p,
    icon: (cfg.ai.icons && cfg.ai.icons[p.id]) || p.icon
  }));

  const maskedKeys = {};
  Object.entries(cfg.ai.apiKeys).forEach(([k, v]) => { maskedKeys[k] = mask(v); });
  res.json({ success: true, data: { ...cfg.ai, apiKeys: maskedKeys, allProviders: mergedProviders } });
});

// DELETE /api/admin/ai/keys/:providerId — remove a provider API key
router.delete('/ai/keys/:providerId', async (req, res) => {
  const { providerId } = req.params;
  const cfg = await readConfig();
  if (cfg.ai.apiKeys) delete cfg.ai.apiKeys[providerId];
  // If the active provider was removed, fall back to the first provider that still has a key
  if (cfg.ai.provider === providerId) {
    const remaining = Object.keys(cfg.ai.apiKeys || {});
    cfg.ai.provider = remaining[0] || 'groq';
    const fallbackProvider = ALL_PROVIDERS.find(p => p.id === cfg.ai.provider);
    cfg.ai.model = fallbackProvider?.models[0]?.id || 'openai/gpt-oss-120b';
  }
  await writeConfig(cfg);

  // Merge custom icons to ALL_PROVIDERS
  const mergedProviders = ALL_PROVIDERS.map(p => ({
    ...p,
    icon: (cfg.ai.icons && cfg.ai.icons[p.id]) || p.icon
  }));

  const maskedKeys = {};
  Object.entries(cfg.ai.apiKeys || {}).forEach(([k, v]) => { maskedKeys[k] = mask(v); });
  res.json({ success: true, data: { ...cfg.ai, apiKeys: maskedKeys, allProviders: mergedProviders } });
});

/* ── Users ────────────────────────── */
// GET /api/admin/users — every registered user with activity info, plus summary stats.
router.get('/users', async (_req, res) => {
  try {
    const User = require('../models/User');
    const col = await User.getCollection();
    const docs = await col.find({}, { sort: { createdAt: -1 } });

    const users = docs.map((u) => {
      const lastLogin = u.lastLogin || null;
      const lastActive = u.lastActive || null;
      // "Last seen" = most recent of activity / login
      const seenCandidates = [lastActive, lastLogin].filter(Boolean).map((d) => new Date(d).getTime());
      return {
        id: u._id,
        name: u.name || '',
        email: u.email,
        picture: u.picture || null,
        signupMethod: u.signupMethod || 'email',
        emailVerified: !!u.emailVerified,
        accountStatus: u.accountStatus || 'active',
        createdAt: u.createdAt || null,
        lastLogin,
        lastActive,
        lastSeen: seenCandidates.length ? new Date(Math.max(...seenCandidates)) : null,
      };
    });

    const now = Date.now();
    const within = (d, ms) => d && now - new Date(d).getTime() <= ms;
    const DAY = 24 * 60 * 60 * 1000;
    const stats = {
      total: users.length,
      onlineNow: users.filter((u) => within(u.lastSeen, 5 * 60 * 1000)).length,
      activeToday: users.filter((u) => within(u.lastSeen, DAY)).length,
      active7d: users.filter((u) => within(u.lastSeen, 7 * DAY)).length,
      new7d: users.filter((u) => within(u.createdAt, 7 * DAY)).length,
      google: users.filter((u) => u.signupMethod === 'google').length,
    };

    res.json({ success: true, data: users, stats });
  } catch (err) {
    console.error('[admin] users list error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to load users' });
  }
});

/* ── RAG ──────────────────────────── */
router.get('/rag', async (_req, res) => res.json({ success: true, data: (await readConfig()).rag }));
router.put('/rag', async (req, res) => {
  const cfg = await readConfig(); cfg.rag = { ...cfg.rag, ...req.body };
  await writeConfig(cfg); res.json({ success: true, data: cfg.rag });
});

/* ── Profile ──────────────────────── */
router.get('/profile', async (_req, res) => res.json({ success: true, data: (await readConfig()).profile }));
router.put('/profile', async (req, res) => {
  const cfg = await readConfig(); cfg.profile = { ...cfg.profile, ...req.body };
  await writeConfig(cfg); res.json({ success: true, data: cfg.profile });
});

router.put('/change-password', (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  const configuredPassword = getAdminPassword();
  if (!configuredPassword) {
    return res.status(400).json({
      success: false,
      message: 'ADMIN_PASSWORD is not configured. Set it in the backend environment before changing it here.'
    });
  }
  if (currentPassword !== configuredPassword)
    return res.status(400).json({ success: false, message: 'Current password is incorrect' });
  process.env.ADMIN_PASSWORD = newPassword;
  res.json({ success: true, message: 'Password updated (until server restart). Add ADMIN_PASSWORD to .env to persist.' });
});

module.exports = router;
