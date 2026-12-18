const mongoose = require('../config/dbCompat');

/**
 * A set of file changes the assistant prepared, waiting for the user's approval.
 * `files` never changes after creation: what the user reviewed is what gets committed.
 *
 * Status flow (changed only through GithubChange.transition, which is atomic):
 *   pending → creating → created
 *                      → pending   (failed; safe to retry, see createPullRequest)
 *   pending → cancelled | replaced
 */
const githubChangeSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    conversationId: { type: String, default: null, index: true },
    /** ChatHistory.messageId of the reply this change is shown under */
    messageId: { type: String, default: null, index: true },
    repo: { type: String, required: true }, // owner/name
    baseBranch: { type: String, required: true },
    title: { type: String, default: '' },
    description: { type: String, default: '' },
    /** [{ path, action: 'edit'|'create'|'delete', baseSha, content, diff, additions, deletions }] */
    files: { type: Array, default: () => [] },
    status: { type: String, default: 'pending' },
    error: { type: String, default: null },
    startedAt: { type: Date, default: null },
    prNumber: { type: Number, default: null },
    prUrl: { type: String, default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('GithubChange', githubChangeSchema);
