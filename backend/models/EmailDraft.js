const mongoose = require('../config/dbCompat');

/**
 * An email the assistant wrote that is waiting for the user's approval.
 *
 * Status flow (changed only through EmailDraft.transition, which is atomic):
 *   pending → sending → sent
 *                     → pending   (Gmail rejected it; nothing was sent)
 *                     → unknown   (no clear answer from Gmail; it may have been sent)
 *   pending → cancelled | replaced
 */
const emailDraftSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    conversationId: { type: String, default: null, index: true },
    /** ChatHistory.messageId of the reply this draft is shown under */
    messageId: { type: String, default: null, index: true },
    kind: { type: String, enum: ['new', 'reply'], default: 'new' },
    to: { type: Array, default: () => [] },
    cc: { type: Array, default: () => [] },
    subject: { type: String, default: '' },
    body: { type: String, default: '' },
    // Gmail threading (replies only)
    threadId: { type: String, default: null },
    inReplyTo: { type: String, default: null },
    references: { type: String, default: null },
    status: { type: String, default: 'pending' },
    error: { type: String, default: null },
    sendingAt: { type: Date, default: null },
    sentAt: { type: Date, default: null },
    gmailMessageId: { type: String, default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('EmailDraft', emailDraftSchema);
