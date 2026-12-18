/**
 * gmailService.js — writing and sending Gmail messages.
 *
 * The AI can only call the prepare* functions, which build a draft and send nothing.
 * sendDraft is called only by POST /api/gmail/drafts/:id/send, i.e. the user's click.
 */
const { googleRequest } = require('./googleApi');
const EmailDraft = require('../models/EmailDraft');

const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const MAX_RECIPIENTS = 20;
const MAX_SUBJECT = 300;
const MAX_BODY = 50000;
const SENDING_TIMEOUT_MS = 2 * 60 * 1000;

const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

const userError = (message, status = 400) => Object.assign(new Error(message), { status, userFacing: true });

/** Gmail scopes that allow sending. */
const scopesAllowSending = (scope) =>
  String(scope || '').split(/\s+/).some((s) => /\/auth\/gmail\.(modify|send)$/.test(s) || s === 'https://mail.google.com/');

const canSendGmail = (user) =>
  !!(user?.permissions?.gmail && user?.permissions?.gmailSend && (user.tokens?.gmail || user.googleToken));

// ---------------------------------------------------------------------------
// Addresses and validation
// ---------------------------------------------------------------------------
/** "Ravi, K" <r@x.com>, b@y.com → ['r@x.com', 'b@y.com'] (commas inside quotes are kept together) */
const parseAddresses = (value) => {
  const source = Array.isArray(value) ? value.join(',') : String(value || '');
  const parts = source.match(/(?:"(?:\\.|[^"\\])*"|<[^>]*>|[^,;"<])+/g) || [];
  const out = [];
  for (const part of parts) {
    const angle = /<([^>]*)>\s*$/.exec(part.trim());
    const address = (angle ? angle[1] : part).trim();
    if (address && !out.some((a) => a.toLowerCase() === address.toLowerCase())) out.push(address);
  }
  return out;
};

const oneLine = (s) => String(s ?? '').replace(/[\r\n\0]+/g, ' ').trim();

/** Cleans draft fields and throws a readable error if something is wrong. */
const normalizeContent = ({ to, cc, subject, body }, { requireRecipient = false } = {}) => {
  const toList = parseAddresses(to);
  const ccList = parseAddresses(cc).filter((a) => !toList.some((t) => t.toLowerCase() === a.toLowerCase()));
  const bad = [...toList, ...ccList].find((a) => !EMAIL_RE.test(a));
  if (bad) throw userError(`"${bad.slice(0, 100)}" is not a valid email address.`);
  if (toList.length + ccList.length > MAX_RECIPIENTS) throw userError(`An email can have at most ${MAX_RECIPIENTS} recipients.`);
  if (requireRecipient && toList.length === 0) throw userError('Add at least one recipient before sending.');
  const text = String(body ?? '').replace(/\r\n?/g, '\n').replace(/\0/g, '').trim();
  if (!text) throw userError('The email is empty.');
  if (text.length > MAX_BODY) throw userError('The email is too long.');
  return { to: toList, cc: ccList, subject: oneLine(subject).slice(0, MAX_SUBJECT), body: text };
};

// ---------------------------------------------------------------------------
// MIME
// ---------------------------------------------------------------------------
/** RFC 2047: encode non-ASCII header text in chunks of at most 45 bytes. */
const encodeHeader = (value) => {
  const text = oneLine(value);
  if (/^[\x20-\x7e]*$/.test(text) && !text.includes('=?')) return text;
  const chunks = [];
  let current = '';
  for (const ch of text) {
    if (Buffer.byteLength(current + ch, 'utf-8') > 45) { chunks.push(current); current = ''; }
    current += ch;
  }
  if (current) chunks.push(current);
  return chunks.map((c) => `=?UTF-8?B?${Buffer.from(c, 'utf-8').toString('base64')}?=`).join('\r\n ');
};

const messageIds = (value) => String(value || '').match(/<[^<>\s]+>/g) || [];

const buildRawMessage = (draft) => {
  const headers = [`To: ${draft.to.join(',\r\n ')}`];
  if (draft.cc?.length) headers.push(`Cc: ${draft.cc.join(',\r\n ')}`);
  headers.push(`Subject: ${encodeHeader(draft.subject)}`);
  const inReplyTo = messageIds(draft.inReplyTo)[0];
  if (inReplyTo) {
    headers.push(`In-Reply-To: ${inReplyTo}`);
    const refs = [...new Set([...messageIds(draft.references), inReplyTo])].slice(-20);
    headers.push(`References: ${refs.join('\r\n ')}`);
  }
  headers.push('MIME-Version: 1.0', 'Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64');
  const body = Buffer.from(draft.body.replace(/\n/g, '\r\n'), 'utf-8').toString('base64').replace(/.{76}(?=.)/g, '$&\r\n');
  return Buffer.from(`${headers.join('\r\n')}\r\n\r\n${body}`, 'utf-8')
    .toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

// ---------------------------------------------------------------------------
// Preparing drafts (safe for the AI to call: nothing is sent)
// ---------------------------------------------------------------------------
const prepareNewEmail = (args) => ({
  kind: 'new',
  ...normalizeContent(args),
  threadId: null,
  inReplyTo: null,
  references: null,
});

/** Recipients, subject and thread come from the original email, not from the AI. */
const prepareReply = async (user, { messageId, body, replyAll }) => {
  if (!/^[A-Za-z0-9_-]+$/.test(String(messageId || ''))) throw userError('Unknown email. Search for it first and use its id.');
  const [original, profile] = await Promise.all([
    googleRequest(user, 'gmail', { url: `${GMAIL_API}/messages/${messageId}`, params: { format: 'metadata' } }),
    googleRequest(user, 'gmail', { url: `${GMAIL_API}/profile` }),
  ]);
  const headers = original.payload?.headers || [];
  const get = (name) => headers.find((h) => h.name.toLowerCase() === name)?.value || '';

  const me = String(profile.emailAddress || '').toLowerCase();
  const notMe = (a) => a.toLowerCase() !== me;
  const sentByMe = parseAddresses(get('from')).some((a) => !notMe(a));

  // Replying to something I sent continues the thread with the people I wrote to
  let to = parseAddresses(sentByMe ? get('to') : (get('reply-to') || get('from')));
  let cc = [];
  if (replyAll === true) {
    cc = [...(sentByMe ? [] : parseAddresses(get('to'))), ...parseAddresses(get('cc'))].filter(notMe);
  }
  if (to.some(notMe)) to = to.filter(notMe);

  const subject = get('subject');
  return {
    kind: 'reply',
    ...normalizeContent({ to, cc, subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`, body }),
    threadId: original.threadId || null,
    inReplyTo: messageIds(get('message-id'))[0] || null,
    references: messageIds(get('references')).join(' ') || null,
  };
};

// ---------------------------------------------------------------------------
// Draft storage
// ---------------------------------------------------------------------------
/** What the browser gets to see. */
const publicDraft = (d) => {
  const stuck = d.status === 'sending' && Date.now() - new Date(d.sendingAt || 0).getTime() > SENDING_TIMEOUT_MS;
  return {
    id: String(d._id),
    messageId: d.messageId,
    kind: d.kind,
    to: d.to || [],
    cc: d.cc || [],
    subject: d.subject || '',
    body: d.body || '',
    status: stuck ? 'unknown' : d.status,
    error: d.error || null,
    sentAt: d.sentAt || null,
  };
};

/** Saves the drafts made during one chat reply. Returns them plus the ids of drafts they replace. */
const saveDrafts = async (userId, conversationId, messageId, prepared = []) => {
  const drafts = [];
  const replacedIds = [];
  for (const { replaceDraftId, ...fields } of prepared) {
    if (replaceDraftId && conversationId) {
      const old = await EmailDraft.transition(
        { _id: String(replaceDraftId), userId, conversationId, status: 'pending' },
        { status: 'replaced' }
      );
      if (old) replacedIds.push(String(old._id));
    }
    drafts.push(publicDraft(await EmailDraft.create({ ...fields, userId, conversationId, messageId })));
  }
  return { drafts, replacedIds };
};

// ---------------------------------------------------------------------------
// User actions on a draft
// ---------------------------------------------------------------------------
const changePending = async (userId, draftId, fields) => {
  const draft = await EmailDraft.transition(
    { _id: String(draftId), userId: String(userId), status: 'pending' },
    fields
  );
  if (!draft) throw userError('This email was already sent, cancelled or replaced.', 409);
  return draft;
};

const updateDraft = async (userId, draftId, content) =>
  publicDraft(await changePending(userId, draftId, { ...normalizeContent(content), error: null }));

const cancelDraft = async (userId, draftId) =>
  publicDraft(await changePending(userId, draftId, { status: 'cancelled' }));

/**
 * Sends a pending draft with exactly the content the user approved.
 * Moving pending → sending is atomic, so a double click sends one email.
 */
const sendDraft = async (user, draftId, content) => {
  if (!canSendGmail(user)) {
    throw userError('TOM.AI does not have permission to send email yet. Open Connect and choose "Allow sending" for Gmail.', 403);
  }
  const approved = normalizeContent(content, { requireRecipient: true });
  const draft = await changePending(user._id, draftId, {
    ...approved, status: 'sending', sendingAt: new Date(), error: null,
  });
  const finish = (fields) =>
    EmailDraft.transition({ _id: String(draftId), userId: String(user._id), status: 'sending' }, fields);

  let sent;
  try {
    sent = await googleRequest(user, 'gmail', {
      method: 'post',
      url: `${GMAIL_API}/messages/send`,
      data: { raw: buildRawMessage(draft), ...(draft.threadId ? { threadId: draft.threadId } : {}) },
    });
  } catch (err) {
    const status = err.response?.status;
    // A 4xx (or a failed token refresh) means Gmail did not accept the message
    if (err.notSent || (status >= 400 && status < 500)) {
      const reason = err.response?.data?.error?.message || err.message;
      console.error('[Gmail] Send rejected:', status, reason);
      const message = `Gmail did not send this email: ${reason}`;
      await finish({ status: 'pending', error: message });
      throw userError(message, 502);
    }
    console.error('[Gmail] Send result unknown:', status || err.message);
    const message = 'Gmail did not confirm this email. Check your Sent folder before trying again.';
    await finish({ status: 'unknown', error: message });
    throw Object.assign(userError(message, 502), { draftStatus: 'unknown' });
  }

  const result = { status: 'sent', sentAt: new Date(), gmailMessageId: sent?.id || null };
  try {
    await finish(result);
  } catch (err) {
    // The email is out; a failed status update must not look like a failed send
    console.error('[Gmail] Sent, but could not update the draft:', err.message);
  }
  return publicDraft({ ...draft, ...result });
};

module.exports = {
  scopesAllowSending, canSendGmail, parseAddresses, normalizeContent, buildRawMessage,
  prepareNewEmail, prepareReply, publicDraft, saveDrafts, updateDraft, cancelDraft, sendDraft,
};
