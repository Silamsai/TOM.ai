const jwt = require('jsonwebtoken');
const { ERRORS } = require('../config/constants');

// Record when each user was last seen, for the admin panel's Users view.
// Writes at most once per user every 2 minutes so busy chats don't hammer the DB.
const ACTIVITY_WRITE_INTERVAL_MS = 2 * 60 * 1000;
const lastActivityWrite = new Map();

const touchLastActive = (userId) => {
  const now = Date.now();
  const prev = lastActivityWrite.get(userId) || 0;
  if (now - prev < ACTIVITY_WRITE_INTERVAL_MS) return;
  lastActivityWrite.set(userId, now);
  if (lastActivityWrite.size > 5000) lastActivityWrite.clear();

  // Lazy require avoids a circular import at module load time.
  const User = require('../models/User');
  // Atomic single-field write: doesn't bump updatedAt or race with user.save().
  User.getCollection()
    .then((col) => col.setFieldById(userId, 'lastActive', new Date()))
    .catch((err) => console.error('[auth] lastActive update failed:', err.message));
};

/**
 * Authentication middleware.
 * Extracts and verifies the Bearer JWT from the Authorization header.
 * Attaches `req.userId` and `req.user` on success.
 */
const authMiddleware = (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, message: ERRORS.NO_TOKEN });
  }

  const token = authHeader.split(' ')[1];

  try {
    if (!process.env.JWT_SECRET) {
      return res.status(503).json({ success: false, message: 'Server auth is misconfigured.' });
    }
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    // Admin tokens are signed with a different secret and won't reach here,
    // but guard against tokens with role:'admin' that somehow pass
    if (decoded.role === 'admin') {
      return res.status(401).json({ success: false, message: 'Admin token cannot access user routes.' });
    }
    if (!decoded.userId) {
      return res.status(401).json({ success: false, message: ERRORS.INVALID_TOKEN });
    }
    req.userId = decoded.userId;
    req.userEmail = decoded.email;
    touchLastActive(decoded.userId);
    next();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ success: false, message: 'Token has expired. Please log in again.' });
    }
    return res.status(401).json({ success: false, message: ERRORS.INVALID_TOKEN });
  }
};

module.exports = authMiddleware;
