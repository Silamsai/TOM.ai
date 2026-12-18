/**
 * googleApi.js — access checks, token refresh and requests for the user's Google services.
 */
const axios = require('axios');
const User = require('../models/User');

const hasServiceAccess = (user, service) => {
  if (!user) return false;
  return !!(user.permissions?.[service] && (user.tokens?.[service] || user.googleToken));
};

const getServiceAccessToken = (user, service) => {
  if (!user) return null;
  return user.tokens?.[service] || user.googleToken || null;
};

// ---- Google API Helpers ------------------------
const refreshGoogleToken = async (user) => {
  console.log('[Google Auth] Access token expired, attempting refresh...');
  const refreshRes = await axios.post('https://oauth2.googleapis.com/token', {
    client_id: process.env.GOOGLE_CLIENT_ID,
    client_secret: process.env.GOOGLE_CLIENT_SECRET,
    refresh_token: user.googleRefreshToken,
    grant_type: 'refresh_token',
  });
  const newToken = refreshRes.data.access_token;

  // Update user inside DB
  const dbUser = await User.findById(user._id);
  if (dbUser) {
    dbUser.googleToken = newToken;
    if (dbUser.tokens) {
      for (const service of ['gmail', 'calendar', 'tasks', 'drive']) {
        if (dbUser.permissions?.[service]) {
          dbUser.tokens[service] = newToken;
        }
      }
    }
    await dbUser.save({ validateBeforeSave: false });
  }

  user.googleToken = newToken;
  user.tokens = user.tokens || {};
  for (const service of ['gmail', 'calendar', 'tasks', 'drive']) {
    if (user.permissions?.[service]) {
      user.tokens[service] = newToken;
    }
  }
};

/**
 * Calls a Google API as the user, refreshing an expired access token once.
 * Retrying after a 401 is safe for writes too: Google rejected the first call.
 * Errors marked `notSent` never reached the API with a valid token.
 */
const googleRequest = async (user, service, { method = 'get', url, params, data }) => {
  const call = () => {
    const accessToken = getServiceAccessToken(user, service);
    if (!accessToken) {
      throw Object.assign(new Error(`${service} is not connected. Please reconnect Google services.`), { notSent: true });
    }
    return axios({ method, url, params, data, headers: { Authorization: `Bearer ${accessToken}` } });
  };
  try {
    return (await call()).data;
  } catch (err) {
    if (err.response?.status !== 401 || !user.googleRefreshToken) throw err;
    try {
      await refreshGoogleToken(user);
    } catch (refreshErr) {
      console.error('[Google Auth] Token refresh unsuccessful:', refreshErr.message);
      throw Object.assign(new Error('Google connection expired. Please reconnect Google.'), { notSent: true });
    }
    return (await call()).data;
  }
};

const makeGoogleRequestWithRetry = (user, url, params = {}, service = 'gmail') =>
  googleRequest(user, service, { url, params });

module.exports = { hasServiceAccess, getServiceAccessToken, refreshGoogleToken, googleRequest, makeGoogleRequestWithRetry };
