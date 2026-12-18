const express = require('../config/expressCompat');
const router = express.Router();
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const authMiddleware = require('../middleware/auth');
const { CONNECTORS, getCredentials, isConfigured } = require('../services/connectors');
const { canEditGithub, scopesAllowEditing } = require('../services/githubEditService');

/**
 * Third-party connectors (GitHub, Notion, Slack)
 *
 *   GET  /api/connectors/status                  → which connectors are configured / connected
 *   GET  /api/connectors/:id/connect-url         → provider consent URL (state is a signed, 10-min token)
 *   POST /api/connectors/:id/callback            → exchange code, store token on the user
 *   POST /api/connectors/:id/disconnect          → remove the stored token
 *
 * Redirect URI: <frontend>/connect/callback (must be registered in each provider's app settings).
 */

router.use(authMiddleware);

const DEFAULT_REDIRECT = 'http://localhost:3000/connect/callback';

const allowedRedirects = () => {
  const list = [
    DEFAULT_REDIRECT,
    process.env.CONNECTOR_REDIRECT_URI,
    process.env.FRONTEND_URL ? `${process.env.FRONTEND_URL.replace(/\/$/, '')}/connect/callback` : null,
  ].filter(Boolean);
  return [...new Set(list)];
};

const resolveRedirect = (requested) => (allowedRedirects().includes(requested) ? requested : allowedRedirects()[0]);

const stateSecret = () => {
  if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is not configured');
  return `${process.env.JWT_SECRET}-connector-state`;
};

const getConnector = (req, res) => {
  const connector = CONNECTORS[req.params.id];
  if (!connector) {
    res.status(404).json({ success: false, message: 'Unknown connector.' });
    return null;
  }
  return connector;
};

// GET /api/connectors/status
router.get('/status', async (req, res, next) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' });
    const conns = user.connectors || {};
    const data = {};
    for (const c of Object.values(CONNECTORS)) {
      const conn = conns[c.id];
      data[c.id] = {
        configured: isConfigured(c),
        connected: !!conn?.accessToken,
        account: conn?.accountName || conn?.account || null,
        connectedAt: conn?.connectedAt || null,
      };
    }
    data.github.canEdit = canEditGithub(user);
    // Reconnecting only helps if the app asks GitHub for write access
    data.github.editAvailable = scopesAllowEditing(process.env.GITHUB_SCOPES);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

// GET /api/connectors/:id/connect-url
router.get('/:id/connect-url', (req, res) => {
  const connector = getConnector(req, res);
  if (!connector) return;
  if (!isConfigured(connector)) {
    return res.status(503).json({
      success: false,
      message: `${connector.name} is not set up yet. Add ${connector.envPrefix}_CLIENT_ID and ${connector.envPrefix}_CLIENT_SECRET to the backend.`,
    });
  }
  const redirectUri = resolveRedirect(req.query?.redirectUri);
  const state = jwt.sign({ uid: String(req.userId), cid: connector.id }, stateSecret(), { expiresIn: '10m' });
  const { clientId } = getCredentials(connector);
  res.json({ success: true, data: { authUrl: connector.authUrl({ clientId, redirectUri, state }) } });
});

// POST /api/connectors/:id/callback
router.post('/:id/callback', async (req, res) => {
  const connector = getConnector(req, res);
  if (!connector) return;
  try {
    const { code, state, redirectUri: requested } = req.body || {};
    if (!code || !state) return res.status(400).json({ success: false, message: 'Missing authorization code or state.' });

    let payload;
    try {
      payload = jwt.verify(state, stateSecret());
    } catch {
      return res.status(400).json({ success: false, message: 'This connection link expired. Please try connecting again.' });
    }
    if (payload.uid !== String(req.userId) || payload.cid !== connector.id) {
      return res.status(403).json({ success: false, message: 'Invalid connection state.' });
    }

    const { clientId, clientSecret } = getCredentials(connector);
    const result = await connector.exchange({ code, clientId, clientSecret, redirectUri: resolveRedirect(requested) });

    await User.findByIdAndUpdate(req.userId, {
      [`connectors.${connector.id}`]: { ...result, connectedAt: new Date() },
    });

    res.json({ success: true, message: `${connector.name} connected.`, data: { id: connector.id, account: result.accountName || result.account } });
  } catch (err) {
    console.error(`[Connectors] ${connector.id} callback failed:`, err.message);
    res.status(400).json({ success: false, message: `Could not connect ${connector.name}: ${err.message}` });
  }
});

// POST /api/connectors/:id/disconnect
router.post('/:id/disconnect', async (req, res, next) => {
  const connector = getConnector(req, res);
  if (!connector) return;
  try {
    await User.updateOne({ _id: req.userId }, { $unset: { [`connectors.${connector.id}`]: '' } });
    res.json({ success: true, message: `${connector.name} disconnected.` });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
