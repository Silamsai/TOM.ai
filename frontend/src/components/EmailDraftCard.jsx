import React, { useEffect, useState } from 'react';
import { Mail, Reply, Send, Pencil, X, Check, AlertTriangle } from 'lucide-react';
import { sendEmailDraft, updateEmailDraft, cancelEmailDraft } from '../services/api';
import '../styles/email-draft.css';

const toForm = (d) => ({
  to: (d.to || []).join(', '),
  cc: (d.cc || []).join(', '),
  subject: d.subject || '',
  body: d.body || '',
});

const STATUS_TEXT = {
  sending: 'Sending…',
  sent: 'Sent',
  cancelled: 'Cancelled, not sent',
  replaced: 'Replaced by a newer draft',
  unknown: 'Not confirmed. Check your Sent folder',
};

/** An email written by the AI. It is only sent when the user clicks Send here. */
const EmailDraftCard = ({ draft, onChange }) => {
  const [form, setForm] = useState(() => toForm(draft));
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(null); // 'send' | 'save' | 'cancel'
  const [error, setError] = useState(draft.error || '');

  useEffect(() => {
    setForm(toForm(draft));
    setError(draft.error || '');
  }, [draft]);

  const pending = draft.status === 'pending';
  const isEditing = pending && editing;
  const hasRecipient = form.to.trim().length > 0;
  const setField = (name) => (e) => setForm((f) => ({ ...f, [name]: e.target.value }));

  const run = async (action, request) => {
    if (busy) return;
    setBusy(action);
    setError('');
    try {
      const res = await request();
      setEditing(false);
      onChange(res.data.data);
    } catch (err) {
      const data = err.response?.data;
      if (data?.draftStatus) {
        setEditing(false);
        onChange({ ...draft, status: data.draftStatus, error: data.message });
      } else if (action === 'send' && !err.response) {
        // The request may have reached the server, so don't offer Send again
        setEditing(false);
        onChange({ ...draft, status: 'unknown', error: 'Lost connection while sending. Check your Sent folder before trying again.' });
      } else {
        setError(data?.message || 'Something went wrong. Please try again.');
      }
    } finally {
      setBusy(null);
    }
  };

  const discardEdits = () => {
    setForm(toForm(draft));
    setEditing(false);
    setError('');
  };

  const field = (name, label, placeholder) => (
    <label className="email-draft-field">
      <span>{label}</span>
      <input type="text" value={form[name]} onChange={setField(name)} placeholder={placeholder} disabled={!!busy} />
    </label>
  );

  return (
    <section className={`email-draft email-draft-${draft.status}`} aria-label="Email draft">
      <header className="email-draft-head">
        {draft.kind === 'reply' ? <Reply size={15} /> : <Mail size={15} />}
        <span>{draft.kind === 'reply' ? 'Reply' : 'New email'}</span>
        <span className="email-draft-status" role="status">
          {draft.status === 'sent' && <Check size={13} />}
          {draft.status === 'unknown' && <AlertTriangle size={13} />}
          {STATUS_TEXT[busy === 'send' ? 'sending' : draft.status] || 'Not sent yet'}
        </span>
      </header>

      {isEditing ? (
        <div className="email-draft-form">
          {field('to', 'To', 'name@example.com')}
          {field('cc', 'Cc', 'Optional')}
          {field('subject', 'Subject', '')}
          <textarea
            value={form.body}
            onChange={setField('body')}
            rows={Math.min(16, Math.max(6, form.body.split('\n').length + 1))}
            aria-label="Email text"
            disabled={!!busy}
          />
        </div>
      ) : (
        <>
          <dl className="email-draft-meta">
            <dt>To</dt>
            <dd className={hasRecipient ? '' : 'email-draft-missing'}>{form.to || 'No recipient. Click Edit to add one.'}</dd>
            {form.cc && <><dt>Cc</dt><dd>{form.cc}</dd></>}
            <dt>Subject</dt>
            <dd>{form.subject || '(no subject)'}</dd>
          </dl>
          <div className="email-draft-body">{form.body}</div>
        </>
      )}

      {error && <p className="email-draft-error" role="alert">{error}</p>}

      {pending && (
        <footer className="email-draft-actions">
          <button
            type="button"
            className="email-draft-btn primary"
            onClick={() => run('send', () => sendEmailDraft(draft.id, form))}
            disabled={!!busy || !hasRecipient}
          >
            <Send size={14} /> {busy === 'send' ? 'Sending…' : 'Send'}
          </button>
          {isEditing ? (
            <>
              <button type="button" className="email-draft-btn" onClick={() => run('save', () => updateEmailDraft(draft.id, form))} disabled={!!busy}>
                <Check size={14} /> {busy === 'save' ? 'Saving…' : 'Save'}
              </button>
              <button type="button" className="email-draft-btn" onClick={discardEdits} disabled={!!busy}>
                <X size={14} /> Discard changes
              </button>
            </>
          ) : (
            <>
              <button type="button" className="email-draft-btn" onClick={() => setEditing(true)} disabled={!!busy}>
                <Pencil size={14} /> Edit
              </button>
              <button type="button" className="email-draft-btn" onClick={() => run('cancel', () => cancelEmailDraft(draft.id))} disabled={!!busy}>
                <X size={14} /> Cancel
              </button>
            </>
          )}
        </footer>
      )}
    </section>
  );
};

export default EmailDraftCard;
