const express = require('../config/expressCompat');
const router = express.Router();
const authMiddleware = require('../middleware/auth');
const { rateLimit } = require('../middleware/rateLimit');
const { transcribe } = require('../services/voiceService');

router.use(authMiddleware);

/** POST /api/voice/transcribe: multipart { file, language? } → { text } */
router.post('/transcribe', rateLimit({ windowMs: 60_000, max: 30, keyPrefix: 'voice' }), async (req, res, next) => {
  try {
    res.json({ success: true, data: { text: await transcribe(req.file, req.body?.language) } });
  } catch (err) {
    if (!err.userFacing) return next(err);
    res.status(err.status).json({ success: false, message: err.message });
  }
});

module.exports = router;
