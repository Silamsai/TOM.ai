const express = require('../config/expressCompat');
const router = express.Router();
const User = require('../models/User');
const authMiddleware = require('../middleware/auth');
const axios = require('axios');
const { scopesAllowSending } = require('../services/gmailService');

/**
 * Google OAuth Integration Routes for TOM.AI
 * Handles connecting Google services (Gmail, Calendar, Tasks) to user accounts.
 *
 * Required .env variables:
 *   GOOGLE_CLIENT_ID=xxx
 *   GOOGLE_CLIENT_SECRET=xxx
 *   GOOGLE_REDIRECT_URI=http://localhost:3000/auth/google/callback
 */

const GOOGLE_SCOPES = {
  // Read, write, send and organise (no permanent delete). Sending still needs the user's click.
  gmail: 'https://www.googleapis.com/auth/gmail.modify',
  calendar: 'https://www.googleapis.com/auth/calendar',
  tasks: 'https://www.googleapis.com/auth/tasks',
  drive: 'https://www.googleapis.com/auth/drive.readonly',
};

const DEFAULT_REDIRECT_URI = 'http://localhost:3000/auth/google/callback';

const getAllowedRedirectUris = () => {
  const list = [
    DEFAULT_REDIRECT_URI,
    process.env.GOOGLE_CONNECT_REDIRECT_URI,
    process.env.GOOGLE_REDIRECT_URI,
    process.env.FRONTEND_URL ? `${process.env.FRONTEND_URL.replace(/\/$/, '')}/auth/google/callback` : null,
  ].filter(Boolean);
  return [...new Set(list)];
};

const isAllowedRedirectUri = (value) => {
  if (!value || !/^https?:\/\/.+/i.test(value)) return false;
  return getAllowedRedirectUris().includes(value);
};

const resolveConnectRedirectUri = (overrideUri) => {
  if (isAllowedRedirectUri(overrideUri)) return overrideUri;
  const allowed = getAllowedRedirectUris();
  return allowed[0] || DEFAULT_REDIRECT_URI;
};

// ============================================================
// GET /api/oauth/google/connect-url
// Generates a Google OAuth URL for connecting Google services.
// This is SEPARATE from the sign-in flow — it requests sensitive
// scopes (Gmail, Calendar, Tasks) for the logged-in user.
// ============================================================
router.get('/google/connect-url', authMiddleware, (req, res) => {
  try {
    const scopes = [
      'openid profile email',
      GOOGLE_SCOPES.gmail,
      GOOGLE_SCOPES.calendar,
      GOOGLE_SCOPES.tasks,
      GOOGLE_SCOPES.drive,
    ].join(' ');

    const redirectUri = resolveConnectRedirectUri(req.query?.redirectUri);

    const params = new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: scopes,
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      state: `connect_${req.userId}`,
    });

    const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
    res.status(200).json({ success: true, data: { authUrl } });
  } catch (error) {
    console.error('[OAuth] Failed to generate connect URL:', error.message);
    res.status(500).json({ success: false, message: 'Failed to generate Google connect URL.' });
  }
});

// ============================================================
// POST /api/oauth/google/connect-callback
// Exchanges authorization code for tokens and stores them
// on the authenticated user's profile.
// ============================================================
router.post('/google/connect-callback', authMiddleware, async (req, res, next) => {
  try {
    const { code, redirectUri: redirectUriOverride } = req.body;
    if (!code) {
      return res.status(400).json({ success: false, message: 'Authorization code missing.' });
    }

    // Must match the redirect_uri used in connect-url
    const redirectUri = resolveConnectRedirectUri(redirectUriOverride);

    // Exchange code for tokens
    const tokenResponse = await axios.post('https://oauth2.googleapis.com/token', {
      code,
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    });

    const { access_token, refresh_token, scope: grantedScopes } = tokenResponse.data;
    const scopeStr = grantedScopes || '';

    // Determine which scopes were actually granted
    const hasGmail = scopeStr.includes('gmail');
    const hasCalendar = scopeStr.includes('calendar');
    const hasTasks = scopeStr.includes('tasks');
    const hasDrive = scopeStr.includes('auth/drive');

    // Build update object
    const update = {
      googleToken: access_token,
    };
    if (refresh_token) {
      update.googleRefreshToken = refresh_token;
    }

    // Set tokens and permissions based on granted scopes
    if (hasGmail) {
      update['tokens.gmail'] = access_token;
      update['permissions.gmail'] = true;
      update['permissions.gmailSend'] = scopesAllowSending(scopeStr);
    }
    if (hasCalendar) {
      update['tokens.calendar'] = access_token;
      update['permissions.calendar'] = true;
    }
    if (hasTasks) {
      update['tokens.tasks'] = access_token;
      update['permissions.tasks'] = true;
    }
    if (hasDrive) {
      update['tokens.drive'] = access_token;
      update['permissions.drive'] = true;
    }

    await User.findByIdAndUpdate(req.userId, update);

    // Fetch updated user to return current integrations state
    const user = await User.findById(req.userId).select('permissions tokens');

    res.status(200).json({
      success: true,
      message: 'Google services connected successfully.',
      data: {
        integrations: {
          gmail: { connected: !!user.permissions?.gmail },
          calendar: { connected: !!user.permissions?.calendar },
          tasks: { connected: !!user.permissions?.tasks },
          drive: { connected: !!user.permissions?.drive },
        },
      },
    });
  } catch (error) {
    console.error('[OAuth] Connect callback error:', error.response?.data || error.message);
    const googleError = error.response?.data?.error_description || error.response?.data?.error || error.message;
    res.status(400).json({
      success: false,
      message: `Failed to connect Google services. ${googleError}`,
    });
  }
});

// ============================================================
// GET /api/oauth/google/auth  (legacy, kept for compatibility)
// ============================================================
router.get('/google/auth', authMiddleware, (req, res) => {
  const scopes = [
    GOOGLE_SCOPES.gmail,
    GOOGLE_SCOPES.calendar,
    GOOGLE_SCOPES.tasks,
  ].join(' ');

  const authUrl =
    `https://accounts.google.com/o/oauth2/v2/auth?` +
    `client_id=${process.env.GOOGLE_CLIENT_ID}` +
    `&redirect_uri=${encodeURIComponent(resolveConnectRedirectUri(req.query?.redirectUri))}` +
    `&response_type=code` +
    `&scope=${encodeURIComponent(scopes)}` +
    `&access_type=offline` +
    `&prompt=consent` +
    `&state=${req.userId}`;

  res.status(200).json({ success: true, data: { authUrl } });
});

// ============================================================
// GET /api/oauth/google/callback (legacy)
// ============================================================
router.get('/google/callback', authMiddleware, async (req, res, next) => {
  try {
    const { code, state } = req.query;
    if (!code) return res.status(400).json({ success: false, message: 'Authorization code missing.' });

    // Bind state to the authenticated user — never trust state as a raw userId alone
    const expectedState = String(req.userId);
    const connectState = `connect_${req.userId}`;
    if (state && state !== expectedState && state !== connectState) {
      return res.status(403).json({ success: false, message: 'Invalid OAuth state.' });
    }

    const tokenResponse = await axios.post('https://oauth2.googleapis.com/token', {
      code,
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: resolveConnectRedirectUri(req.query?.redirectUri),
      grant_type: 'authorization_code',
    });

    const { access_token, refresh_token, scope } = tokenResponse.data;

    const update = {
      googleToken: access_token,
      'tokens.gmail': access_token,
      'tokens.calendar': access_token,
      'tokens.tasks': access_token,
      'permissions.gmail': true,
      'permissions.gmailSend': scopesAllowSending(scope),
      'permissions.calendar': true,
      'permissions.tasks': true,
    };
    if (refresh_token) update.googleRefreshToken = refresh_token;

    await User.findByIdAndUpdate(req.userId, update);

    res.status(200).json({ success: true, message: 'Google account connected successfully.' });
  } catch (error) {
    next(error);
  }
});

// ============================================================
// POST /api/oauth/revoke/gmail
// ============================================================
router.post('/revoke/gmail', authMiddleware, async (req, res, next) => {
  try {
    await User.findByIdAndUpdate(req.userId, {
      'tokens.gmail': null,
      'permissions.gmail': false,
      'permissions.gmailSend': false,
    });
    res.status(200).json({ success: true, message: 'Gmail access revoked.' });
  } catch (error) {
    next(error);
  }
});

// ============================================================
// POST /api/oauth/revoke/calendar
// ============================================================
router.post('/revoke/calendar', authMiddleware, async (req, res, next) => {
  try {
    await User.findByIdAndUpdate(req.userId, {
      'tokens.calendar': null,
      'permissions.calendar': false,
    });
    res.status(200).json({ success: true, message: 'Calendar access revoked.' });
  } catch (error) {
    next(error);
  }
});

// ============================================================
// POST /api/oauth/revoke/tasks
// ============================================================
router.post('/revoke/tasks', authMiddleware, async (req, res, next) => {
  try {
    await User.findByIdAndUpdate(req.userId, {
      'tokens.tasks': null,
      'permissions.tasks': false,
    });
    res.status(200).json({ success: true, message: 'Tasks access revoked.' });
  } catch (error) {
    next(error);
  }
});

// ============================================================
// POST /api/oauth/revoke/drive
// ============================================================
router.post('/revoke/drive', authMiddleware, async (req, res, next) => {
  try {
    await User.findByIdAndUpdate(req.userId, {
      'tokens.drive': null,
      'permissions.drive': false,
    });
    res.status(200).json({ success: true, message: 'Google Drive access revoked.' });
  } catch (error) {
    next(error);
  }
});

// ============================================================
// POST /api/oauth/revoke/all-google
// Revokes all Google integrations at once
// ============================================================
router.post('/revoke/all-google', authMiddleware, async (req, res, next) => {
  try {
    await User.findByIdAndUpdate(req.userId, {
      'tokens.gmail': null,
      'tokens.calendar': null,
      'tokens.tasks': null,
      'tokens.drive': null,
      'permissions.gmail': false,
      'permissions.gmailSend': false,
      'permissions.calendar': false,
      'permissions.tasks': false,
      'permissions.drive': false,
    });
    res.status(200).json({ success: true, message: 'All Google integrations disconnected.' });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
