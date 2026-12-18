import React, { useEffect, useState } from 'react';
import { GitPullRequest, Pencil, X, Check, ExternalLink } from 'lucide-react';
import { approveGithubChange, updateGithubChange, cancelGithubChange } from '../services/api';
import '../styles/email-draft.css';
import '../styles/github-change.css';

const STATUS_TEXT = {
  creating: 'Creating pull request…',
  cancelled: 'Cancelled, nothing changed',
  replaced: 'Replaced by a newer version',
};

const ACTION_TEXT = { create: 'New file', delete: 'Deleted' };
const LINE_CLASS = { '+': 'add', '-': 'del', '@': 'hunk' };

const FileDiff = ({ file, open }) => (
  <details className="gh-file" open={open}>
    <summary>
      <span className="gh-file-path">{file.path}</span>
      {ACTION_TEXT[file.action] && <span className="gh-file-action">{ACTION_TEXT[file.action]}</span>}
      <span className="gh-add">+{file.additions}</span>
      <span className="gh-del">−{file.deletions}</span>
    </summary>
    <pre className="gh-diff">
      {file.diff.split('\n').map((line, i) => (
        <div key={i} className={`gh-line ${LINE_CLASS[line[0]] || ''}`}>{line || ' '}</div>
      ))}
    </pre>
  </details>
);

/** Code changes prepared by the AI. GitHub is only changed when the user approves here. */
const GithubChangeCard = ({ change, onChange }) => {
  const [form, setForm] = useState({ title: change.title, description: change.description });
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(null); // 'approve' | 'save' | 'cancel'
  const [error, setError] = useState(change.error || '');

  useEffect(() => {
    setForm({ title: change.title, description: change.description });
    setError(change.error || '');
  }, [change]);

  const pending = change.status === 'pending';
  const created = change.status === 'created';
  const isEditing = pending && editing;

  const run = async (action, request) => {
    if (busy) return;
    setBusy(action);
    setError('');
    try {
      const res = await request();
      setEditing(false);
      onChange(res.data.data);
    } catch (err) {
      // Approving again is safe: the server continues the same pull request
      setError(err.response?.data?.message || 'Lost connection to the server. You can safely try again.');
    } finally {
      setBusy(null);
    }
  };

  const discardEdits = () => {
    setForm({ title: change.title, description: change.description });
    setEditing(false);
    setError('');
  };

  return (
    <section className={`email-draft gh-change ${created ? 'email-draft-sent' : `email-draft-${change.status}`}`} aria-label="GitHub change">
      <header className="email-draft-head">
        <GitPullRequest size={15} />
        <span className="gh-repo">{change.repo}</span>
        <span className="email-draft-status" role="status">
          {created && <Check size={13} />}
          {created ? `Pull request #${change.prNumber} opened` : STATUS_TEXT[busy === 'approve' ? 'creating' : change.status] || 'Not on GitHub yet'}
        </span>
      </header>

      {isEditing ? (
        <div className="email-draft-form">
          <input type="text" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} aria-label="Pull request title" disabled={!!busy} />
          <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={5} aria-label="Pull request description" disabled={!!busy} />
        </div>
      ) : (
        <div className="gh-summary">
          <strong>{form.title}</strong>
          {form.description && <p>{form.description}</p>}
          <span className="gh-target">Pull request into <code>{change.baseBranch}</code></span>
        </div>
      )}

      {change.files.map((f) => <FileDiff key={f.path} file={f} open={pending && f.action !== 'delete'} />)}

      {error && <p className="email-draft-error" role="alert">{error}</p>}

      {created && (
        <footer className="email-draft-actions">
          <a className="email-draft-btn" href={change.prUrl} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={14} /> View on GitHub
          </a>
        </footer>
      )}

      {pending && (
        <footer className="email-draft-actions">
          <button
            type="button"
            className="email-draft-btn primary"
            onClick={() => run('approve', () => approveGithubChange(change.id, form))}
            disabled={!!busy || !form.title.trim()}
          >
            <GitPullRequest size={14} /> {busy === 'approve' ? 'Creating…' : 'Create pull request'}
          </button>
          {isEditing ? (
            <>
              <button type="button" className="email-draft-btn" onClick={() => run('save', () => updateGithubChange(change.id, form))} disabled={!!busy || !form.title.trim()}>
                <Check size={14} /> {busy === 'save' ? 'Saving…' : 'Save'}
              </button>
              <button type="button" className="email-draft-btn" onClick={discardEdits} disabled={!!busy}>
                <X size={14} /> Discard changes
              </button>
            </>
          ) : (
            <>
              <button type="button" className="email-draft-btn" onClick={() => setEditing(true)} disabled={!!busy} title="Edit the title and description. To change the code, ask in chat.">
                <Pencil size={14} /> Edit text
              </button>
              <button type="button" className="email-draft-btn" onClick={() => run('cancel', () => cancelGithubChange(change.id))} disabled={!!busy}>
                <X size={14} /> Cancel
              </button>
            </>
          )}
        </footer>
      )}
    </section>
  );
};

export default GithubChangeCard;
