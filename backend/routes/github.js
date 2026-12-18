const express = require('../config/expressCompat');
const router = express.Router();
const authMiddleware = require('../middleware/auth');
const { rateLimit } = require('../middleware/rateLimit');
const User = require('../models/User');
const { createPullRequest, updateChange, cancelChange } = require('../services/githubEditService');

/**
 * Code changes prepared by the AI. Only these routes (the user's clicks) act on them.
 *
 *   POST  /api/github/changes/:id/approve  → commit to a new branch and open a pull request
 *   PATCH /api/github/changes/:id          → save an edited { title, description }
 *   POST  /api/github/changes/:id/cancel   → discard
 */
router.use(authMiddleware);

const changeRoute = (action) => async (req, res, next) => {
  try {
    res.json({ success: true, data: await action(req) });
  } catch (err) {
    if (!err.userFacing) return next(err);
    res.status(err.status).json({ success: false, message: err.message });
  }
};

router.post('/changes/:id/approve', rateLimit({ windowMs: 60_000, max: 10, keyPrefix: 'github-pr' }), changeRoute(async (req) => {
  const user = await User.findById(req.userId);
  return createPullRequest(user, req.params.id, req.body || {});
}));

router.patch('/changes/:id', changeRoute((req) => updateChange(req.userId, req.params.id, req.body || {})));

router.post('/changes/:id/cancel', changeRoute((req) => cancelChange(req.userId, req.params.id)));

module.exports = router;
