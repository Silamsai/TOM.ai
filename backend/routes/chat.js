const express = require('../config/expressCompat');
const router = express.Router();
const ChatHistory = require('../models/ChatHistory');
const User = require('../models/User');
const EmailDraft = require('../models/EmailDraft');
const GithubChange = require('../models/GithubChange');
const { sendMessage, generateChatTitle } = require('../services/geminiService');
const { saveDrafts, publicDraft } = require('../services/gmailService');
const { saveChanges, publicChange } = require('../services/githubEditService');
const { isAbusive } = require('../services/conduct');
const authMiddleware = require('../middleware/auth');
const { rateLimit } = require('../middleware/rateLimit');
const { ERRORS, MAX_CHAT_HISTORY } = require('../config/constants');

// All chat routes require authentication
router.use(authMiddleware);

// ============================================================
// POST /api/chat/message
// ============================================================
router.post('/message', rateLimit({ windowMs: 60_000, max: 30, keyPrefix: 'chat' }), async (req, res, next) => {
  try {
    const { message, attachments, conversationId, model, mode } = req.body;

    if (!message || !message.trim()) {
      return res.status(400).json({ success: false, message: ERRORS.MESSAGE_REQUIRED });
    }

    // Fetch the full user: the AI service needs name/persona plus Google tokens & permissions for tools
    const user = await User.findById(req.userId);
    if (!user) return res.status(404).json({ success: false, message: ERRORS.NOT_FOUND });

    // Send message to the AI (Groq by default, or the selected model)
    let payload = message.trim();
    if (attachments && attachments.length > 0) {
      payload = { text: message.trim(), attachments };
    }
    // First message of a conversation? Then name the chat (in parallel with the reply).
    let existingTitle = null;
    let isFirstMessage = false;
    if (conversationId) {
      const first = await ChatHistory.findOne({ userId: req.userId, conversationId }).sort({ timestamp: 1 }).lean();
      isFirstMessage = !first;
      existingTitle = first?.conversationTitle || null;
    }
    const titlePromise = isFirstMessage ? generateChatTitle(message.trim()) : Promise.resolve(existingTitle);

    const [{ response, usage, emailDrafts, githubChanges }, conversationTitle] = await Promise.all([
      sendMessage(req.userId, payload, user, model, mode || 'standard', conversationId || null),
      titlePromise,
    ]);

    // Persist conversation to database
    const chat = await ChatHistory.create({
      userId: req.userId,
      userMessage: message.trim(),
      claudeResponse: response,
      tokens: { input: usage.input, output: usage.output },
      conversationId: conversationId || null,
      conversationTitle: conversationTitle || null,
      model: model || 'openai/gpt-oss-120b',
      attachments: attachments || [],
    });

    // Emails the AI wrote: stored as pending until the user clicks Send
    const { drafts, replacedIds } = await saveDrafts(req.userId, chat.conversationId, chat.messageId, emailDrafts);
    // Code changes the AI prepared: stored as pending until the user approves them
    const { changes, replacedIds: replacedChangeIds } = await saveChanges(req.userId, chat.conversationId, chat.messageId, githubChanges);

    // Index chat in RAG Vector Store (skip abusive exchanges so they never resurface as "context")
    if (!isAbusive(message.trim())) try {
      const { indexChatMessage } = require('../services/ragService');
      const promise = indexChatMessage(req.userId, message.trim(), response).catch(e => console.error('[RAG] Index chat error:', e));
      if (typeof req.waitUntil === 'function') {
        req.waitUntil(promise);
      }
    } catch (e) {
      console.error('[RAG] Index import error:', e);
    }

    res.status(200).json({
      success: true,
      message: 'Message sent successfully.',
      data: {
        messageId: chat.messageId,
        userMessage: chat.userMessage,
        botResponse: chat.claudeResponse,
        timestamp: chat.timestamp,
        tokens: chat.tokens,
        conversationId: chat.conversationId,
        title: chat.conversationTitle,
        isNewConversation: isFirstMessage,
        emailDrafts: drafts,
        replacedDraftIds: replacedIds,
        githubChanges: changes,
        replacedChangeIds,
      },
    });
  } catch (error) {
    console.error('[Chat] Error:', error.message);
    const errMsg = error.message || '';
    if (
      errMsg.toLowerCase().includes('api_key') ||
      errMsg.toLowerCase().includes('api key') ||
      errMsg.toLowerCase().includes('apikey') ||
      errMsg.toLowerCase().includes('groq') ||
      errMsg.toLowerCase().includes('google')
    ) {
      return res.status(500).json({
        success: false,
        message: 'AI brain not working, please wait.'
      });
    }
    next(error);
  }
});

// ============================================================
// GET /api/chat/history
// ============================================================
router.get('/history', async (req, res, next) => {
  try {
    const { conversationId } = req.query;
    const filter = { userId: req.userId };
    if (conversationId) {
      filter.conversationId = conversationId;
    }

    const history = await ChatHistory.find(filter)
      .sort({ timestamp: -1 })
      .limit(MAX_CHAT_HISTORY)
      .lean();

    // Attach email drafts and GitHub changes with their current status (pending, sent, ...)
    const messageIds = history.map((h) => h.messageId).filter(Boolean);
    const forMessages = (Model) => (messageIds.length
      ? Model.find({ userId: req.userId, messageId: { $in: messageIds } }).sort({ createdAt: 1 }).lean()
      : []);
    const [drafts, changes] = await Promise.all([forMessages(EmailDraft), forMessages(GithubChange)]);
    for (const h of history) {
      h.emailDrafts = drafts.filter((d) => d.messageId === h.messageId).map(publicDraft);
      h.githubChanges = changes.filter((c) => c.messageId === h.messageId).map(publicChange);
    }

    // Return in chronological order for display
    res.status(200).json({
      success: true,
      message: 'Chat history retrieved.',
      data: history.reverse(),
    });
  } catch (error) {
    next(error);
  }
});

// ============================================================
// GET /api/chat/conversations — sidebar history list (titles), newest first
// ============================================================
router.get('/conversations', async (req, res, next) => {
  try {
    const rows = await ChatHistory.find({ userId: req.userId })
      .sort({ timestamp: -1 })
      .limit(1000)
      .select('conversationId conversationTitle userMessage timestamp')
      .lean();

    const byId = new Map();
    for (const r of rows) {
      if (!r.conversationId) continue;
      let c = byId.get(r.conversationId);
      if (!c) {
        c = { id: r.conversationId, title: null, firstMessage: '', updatedAt: r.timestamp, createdAt: r.timestamp };
        byId.set(r.conversationId, c);
      }
      // rows are newest-first, so the last one seen is the earliest message
      c.createdAt = r.timestamp;
      c.firstMessage = r.userMessage || c.firstMessage;
      if (r.conversationTitle) c.title = r.conversationTitle;
    }

    const conversations = [...byId.values()].map((c) => ({
      id: c.id,
      // Older chats saved before titles existed get a title from their first message
      title: c.title || (c.firstMessage ? c.firstMessage.replace(/\s+/g, ' ').trim().slice(0, 40) : 'New Chat'),
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    }));

    res.status(200).json({ success: true, message: 'Conversations retrieved.', data: conversations });
  } catch (error) {
    next(error);
  }
});

// ============================================================
// PATCH /api/chat/conversation/:conversationId/title — rename a chat
// ============================================================
router.patch('/conversation/:conversationId/title', async (req, res, next) => {
  try {
    const { conversationId } = req.params;
    const title = String(req.body?.title || '').trim().slice(0, 100);
    if (!title) return res.status(400).json({ success: false, message: 'Title is required.' });
    await ChatHistory.updateMany({ userId: req.userId, conversationId }, { $set: { conversationTitle: title } });
    res.status(200).json({ success: true, message: 'Conversation renamed.', data: { conversationId, title } });
  } catch (error) {
    next(error);
  }
});

// ============================================================
// DELETE /api/chat/conversation/:conversationId
// ============================================================
router.delete('/conversation/:conversationId', async (req, res, next) => {
  try {
    const { conversationId } = req.params;
    const result = await ChatHistory.deleteMany({ userId: req.userId, conversationId });
    await EmailDraft.deleteMany({ userId: req.userId, conversationId });
    await GithubChange.deleteMany({ userId: req.userId, conversationId });
    res.status(200).json({
      success: true,
      message: 'Conversation deleted.',
      data: { deletedCount: result.deletedCount },
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
