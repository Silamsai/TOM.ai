import React, { useState, useEffect, useRef } from 'react';
import {
  Plug,
  Terminal,
  Database,
  User as UserIcon,
  LogOut,
  Sparkles,
  Brain,
  Info,
  Plus,
  Trash2,
  Edit,
  LayoutDashboard,
  CheckCircle,
  Cpu,
  X,
  Zap,
  Bot,
  PenLine,
  Leaf,
  Gem,
  Users,
  Search,
  MessageSquare,
  ArrowUpRight,
  ArrowLeft,
  Activity,
  UserPlus,
  RefreshCw,
  ChevronRight,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import '../styles/admin.css';
import CatLogo from '../components/CatLogo';

const API_BASE_URL = (process.env.REACT_APP_API_URL || '/api').replace(/\/+$/, '');
const API = `${API_BASE_URL}/admin`;
const getToken = () => localStorage.getItem('tom_admin_token');
const authHdr = () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` });

const ICON_ALIASES = {
  '⚡': 'zap',
  '✨': 'sparkles',
  '🧠': 'brain',
  '🤖': 'bot',
  '🔹': 'gem',
  '✍️': 'pen',
  '🎍': 'leaf',
  '🔌': 'plug',
};

const renderIcon = (icon, size = 14) => {
  if (!icon) return <Plug size={size} />;
  if (typeof icon !== 'string') return icon;
  const t = icon.trim();
  if (t.startsWith('<svg')) return <span className="mcp-svg-wrapper" dangerouslySetInnerHTML={{ __html: t }} />;
  if (t.startsWith('data:') || t.startsWith('http') || t.startsWith('/')) return <img src={t} alt="" />;

  const key = ICON_ALIASES[t] || t.toLowerCase();
  switch (key) {
    case 'zap': return <Zap size={size} style={{ color: '#fbbf24' }} />;
    case 'sparkles': return <Sparkles size={size} style={{ color: '#38bdf8' }} />;
    case 'brain': return <Brain size={size} style={{ color: '#a78bfa' }} />;
    case 'bot': return <Bot size={size} style={{ color: '#10b981' }} />;
    case 'gem':
    case 'diamond': return <Gem size={size} style={{ color: '#38bdf8' }} />;
    case 'pen':
    case 'penline': return <PenLine size={size} style={{ color: '#f59e0b' }} />;
    case 'leaf': return <Leaf size={size} style={{ color: '#34d399' }} />;
    case 'terminal': return <Terminal size={size} />;
    case 'plug': return <Plug size={size} />;
    case 'cpu': return <Cpu size={size} />;
    default: return <Cpu size={size} />;
  }
};

/* ── Time / user helpers ─────────────────────────────────────────── */
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const timeAgo = (d) => {
  if (!d) return 'Never';
  const diff = Date.now() - new Date(d).getTime();
  if (diff < MIN) return 'Just now';
  if (diff < HOUR) return `${Math.floor(diff / MIN)}m ago`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h ago`;
  if (diff < 30 * DAY) return `${Math.floor(diff / DAY)}d ago`;
  return new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

const fmtDateTime = (d) => (d
  ? new Date(d).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
  : '—');

const fmtDate = (d) => (d
  ? new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  : '—');

/** Presence bucket from the user's last-seen timestamp. */
const presence = (lastSeen) => {
  if (!lastSeen) return { key: 'never', label: 'Never active' };
  const diff = Date.now() - new Date(lastSeen).getTime();
  if (diff <= 5 * MIN) return { key: 'online', label: 'Online' };
  if (diff <= DAY) return { key: 'recent', label: `Active ${timeAgo(lastSeen)}` };
  return { key: 'idle', label: `Seen ${timeAgo(lastSeen)}` };
};

const AVATAR_COLORS = ['#7c3aed', '#2563eb', '#0891b2', '#059669', '#d97706', '#db2777', '#4f46e5', '#0d9488'];
const avatarColor = (seed = '') => {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
};
const initials = (name, email) => {
  const src = (name || email || '?').trim();
  const parts = src.split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] || '?') + (parts[1]?.[0] || '')).toUpperCase();
};

const Avatar = ({ user, size }) => {
  const [broken, setBroken] = useState(false);
  const online = presence(user.lastSeen).key === 'online';
  return (
    <span className="adm-avatar-wrap">
      <span className={`adm-avatar ${size === 'sm' ? 'sm' : ''}`} style={{ background: avatarColor(user.email) }}>
        {user.picture && !broken
          ? <img src={user.picture} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
          : initials(user.name, user.email)}
      </span>
      {online && <span className="adm-presence" title="Online now" />}
    </span>
  );
};

const PresencePill = ({ lastSeen }) => {
  const p = presence(lastSeen);
  return <span className={`adm-pill ${p.key}`}><span className="dot" />{p.label}</span>;
};

/** Shared loader for /admin/users (used by Dashboard + Users tab). */
const fetchUsers = async () => {
  const r = await fetch(`${API}/users`, { headers: authHdr() });
  const d = await r.json();
  if (!d.success) throw new Error(d.message || 'Failed to load users');
  return { users: d.data || [], stats: d.stats || {} };
};

const Toast = ({ msg, type, onDone }) => {
  useEffect(() => { const id = setTimeout(onDone, 3000); return () => clearTimeout(id); }, [onDone]);
  return <div className={`adm-toast ${type}`}>{msg}</div>;
};

/* ── Login ══════════════════════════════════════════════════════════ */
function LoginScreen({ onLogin }) {
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const handleMouseMove = (e) => {
      document.documentElement.style.setProperty('--mouse-x', `${e.clientX}px`);
      document.documentElement.style.setProperty('--mouse-y', `${e.clientY}px`);
    };
    window.addEventListener('mousemove', handleMouseMove);
    return () => window.removeEventListener('mousemove', handleMouseMove);
  }, []);

  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr('');
    const uClean = u.trim();
    const pClean = p.trim();
    try {
      const r = await fetch(`${API}/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: uClean, password: pClean }) });
      const d = await r.json();
      if (d.success) { localStorage.setItem('tom_admin_token', d.token); onLogin(); }
      else setErr(d.message || 'Login failed');
    } catch { setErr('Cannot reach backend. Is it running?'); }
    setBusy(false);
  };

  return (
    <div className="adm-login-wrap">
      <div className="adm-glow" />
      <div className="adm-login-card">
        <div className="adm-login-logo"><span className="adm-login-mark"><CatLogo size={38} title="tom.ai" /></span></div>
        <div className="adm-login-title">Admin Panel</div>
        <div className="adm-login-sub">Sign in with your admin credentials</div>
        <form onSubmit={submit}>
          <div className="adm-field"><label className="adm-label">Username</label><input className="adm-input" value={u} onChange={e => setU(e.target.value)} placeholder="admin@tomai.com" required /></div>
          <div className="adm-field"><label className="adm-label">Password</label><input className="adm-input" type="password" value={p} onChange={e => setP(e.target.value)} placeholder="••••••••" required /></div>
          {err && <div className="adm-error">{err}</div>}
          <button className="adm-btn adm-btn-primary adm-btn-full" style={{ marginTop: 18 }} disabled={busy}>{busy ? 'Signing in…' : 'Sign In'}</button>
        </form>
        <div style={{ textAlign: 'center', marginTop: 16, fontSize: 12, color: 'var(--adm-dim)' }}>Use the admin credentials configured in your backend environment.</div>
        <a className="adm-login-back" href="/chat"><ArrowLeft size={13} /> Back to TOM.AI chat</a>
      </div>
    </div>
  );
}

/* ══ MCP Tab ═════════════════════════════════════════════════════════ */
function MCPsTab({ toast }) {
  const [mcps, setMcps] = useState([]);
  const [modal, setModal] = useState(null); // null | 'add' | {mcp obj}
  const [form, setForm] = useState({ name: '', desc: '', icon: '', apiKey: '', connectionString: '' });
  const [busy, setBusy] = useState(false);
  const fileRef = useRef();

  const load = () => fetch(`${API}/mcps`, { headers: authHdr() }).then(r => r.json()).then(d => { if (d.success) setMcps(d.data); });
  useEffect(() => { load(); }, []);

  const openAdd = () => { setForm({ name: '', desc: '', icon: '', apiKey: '', connectionString: '' }); setModal('add'); };
  const openEdit = (m) => { setForm({ name: m.name, desc: m.desc, icon: m.icon, apiKey: m.apiKey, connectionString: m.connectionString }); setModal(m); };

  const handleFile = (e) => {
    const f = e.target.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = (ev) => setForm(p => ({ ...p, icon: ev.target.result }));
    r.readAsDataURL(f);
  };

  const save = async () => {
    setBusy(true);
    try {
      if (modal === 'add') {
        await fetch(`${API}/mcps`, { method: 'POST', headers: authHdr(), body: JSON.stringify(form) });
        toast('MCP added', 'success');
      } else {
        await fetch(`${API}/mcps/${modal.id}`, { method: 'PUT', headers: authHdr(), body: JSON.stringify(form) });
        toast('MCP updated', 'success');
      }
      await load(); setModal(null);
    } catch { toast('Save failed', 'error'); }
    setBusy(false);
  };

  const del = async (id) => {
    if (!window.confirm('Delete this MCP?')) return;
    await fetch(`${API}/mcps/${id}`, { method: 'DELETE', headers: authHdr() });
    toast('MCP removed', 'success'); load();
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <div><div className="adm-section-title">MCP Integrations</div><div className="adm-section-sub">Manage connected applications and their API credentials</div></div>
        <button className="adm-btn adm-btn-primary" onClick={openAdd} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          <Plus size={14} /> Add MCP
        </button>
      </div>
      <div className="adm-mcp-grid">
        {mcps.map(m => (
          <div className="adm-mcp-card" key={m.id}>
            <div className="adm-mcp-icon-wrap">{renderIcon(m.icon)}</div>
            <div className="adm-mcp-info">
              <div className="adm-mcp-name">{m.name}</div>
              <div className="adm-mcp-desc">{m.desc || 'No description'}</div>
              {m.connectionString && <div className="adm-mcp-conn">{m.connectionString}</div>}
              <div className="adm-mcp-actions">
                <button className="adm-btn adm-btn-secondary adm-btn-sm" onClick={() => openEdit(m)} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <Edit size={12} /> Edit
                </button>
                <button className="adm-btn adm-btn-danger adm-btn-sm" onClick={() => del(m.id)} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <Trash2 size={12} /> Delete
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {modal && (
        <div className="adm-overlay" onClick={() => setModal(null)}>
          <div className="adm-modal" onClick={e => e.stopPropagation()}>
            <div className="adm-modal-header">
              <div className="adm-modal-title">{modal === 'add' ? 'Add New MCP' : 'Edit MCP'}</div>
              <button className="adm-btn adm-btn-secondary adm-btn-sm" onClick={() => setModal(null)} style={{ display: 'inline-flex', alignItems: 'center' }}>
                <X size={14} />
              </button>
            </div>
            <div className="adm-modal-body">
              <div className="adm-logo-upload">
                <div className="adm-logo-preview">{form.icon ? renderIcon(form.icon) : <Plug size={20} />}</div>
                <div>
                  <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleFile} />
                  <button className="adm-btn adm-btn-secondary adm-btn-sm" onClick={() => fileRef.current.click()}>Upload Logo</button>
                  <div className="adm-upload-hint">Or paste SVG / URL below</div>
                </div>
              </div>
              <div className="adm-field"><label className="adm-label">Icon (SVG / URL)</label><input className="adm-input" value={form.icon} onChange={e => setForm(p => ({ ...p, icon: e.target.value }))} placeholder="<svg>... or https://... or Plug icon" /></div>
              <div className="adm-field"><label className="adm-label">Name *</label><input className="adm-input" value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} placeholder="Gmail" /></div>
              <div className="adm-field"><label className="adm-label">Description</label><input className="adm-input" value={form.desc} onChange={e => setForm(p => ({ ...p, desc: e.target.value }))} placeholder="Read emails & draft replies" /></div>
              <div className="adm-field"><label className="adm-label">API / Connection String</label><input className="adm-input" value={form.connectionString} onChange={e => setForm(p => ({ ...p, connectionString: e.target.value }))} placeholder="https://api.example.com" /></div>
              <div className="adm-field"><label className="adm-label">API Key</label><input className="adm-input" type="password" value={form.apiKey} onChange={e => setForm(p => ({ ...p, apiKey: e.target.value }))} placeholder="Enter API key…" /></div>
              <div className="adm-modal-actions">
                <button className="adm-btn adm-btn-secondary" onClick={() => setModal(null)}>Cancel</button>
                <button className="adm-btn adm-btn-primary" onClick={save} disabled={busy || !form.name}>{busy ? 'Saving…' : 'Save'}</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ══ AI Tab (Read-Only Status View) ═════════════════════════════════ */
function AITab({ toast }) {
  const [ai, setAi] = useState({ provider: 'groq', model: '', allProviders: [] });
  const [selectedProvId, setSelectedProvId] = useState('groq');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [iconInput, setIconInput] = useState('');
  const [busy, setBusy] = useState(false);

  const loadAi = () => {
    fetch(`${API}/ai`, { headers: authHdr() })
      .then(r => r.json())
      .then(d => { if (d.success) setAi(d.data); });
  };

  useEffect(() => {
    loadAi();
  }, []);

  const activeProvider = (ai.allProviders || []).find(p => p.id === ai.provider);
  const selectedProvider = (ai.allProviders || []).find(p => p.id === selectedProvId) || (ai.allProviders || []).find(p => p.id === 'groq');

  // get configured key for current selected provider
  const isKeyLinked = ai.apiKeys && !!ai.apiKeys[selectedProvId];
  const maskedKey = ai.apiKeys ? ai.apiKeys[selectedProvId] : '';

  useEffect(() => {
    if (selectedProvider) {
      setIconInput(selectedProvider.icon || '');
    }
  }, [selectedProvId, selectedProvider]);

  const getProviderIcon = (idOrProv, size = 16) => {
    const prov = typeof idOrProv === 'string'
      ? (ai.allProviders || []).find(p => p.id === idOrProv)
      : idOrProv;

    if (prov && prov.icon) {
      const t = String(prov.icon).trim();
      if (t.startsWith('<svg')) {
        return <span className="mcp-svg-wrapper" style={{ width: size, height: size, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }} dangerouslySetInnerHTML={{ __html: t }} />;
      }
      if (t.startsWith('data:') || t.startsWith('http') || t.startsWith('/')) {
        return <img src={t} alt="" style={{ width: size, height: size, objectFit: 'contain' }} />;
      }
      return <span style={{ fontSize: `${size}px`, lineHeight: 1 }}>{t}</span>;
    }

    const id = prov?.id || idOrProv;
    switch (id) {
      case 'groq': return <Sparkles size={size} />;
      case 'openai': return <Brain size={size} />;
      case 'anthropic': return <Cpu size={size} />;
      default: return <Brain size={size} />;
    }
  };

  const providerColors = {
    groq: 'linear-gradient(135deg, #f55036 0%, #c2410c 100%)',
    openai: 'linear-gradient(135deg, #10a37f 0%, #1a7f64 100%)',
    anthropic: 'linear-gradient(135deg, #d97706 0%, #b45309 100%)',
  };

  const handleLinkKey = async () => {
    if (!apiKeyInput.trim()) {
      toast('Please enter a valid API key', 'error');
      return;
    }
    setBusy(true);
    try {
      const defaultModel = selectedProvider?.models?.[0]?.id || '';
      const res = await fetch(`${API}/ai/keys`, {
        method: 'POST',
        headers: authHdr(),
        body: JSON.stringify({
          providerId: selectedProvId,
          apiKey: apiKeyInput.trim(),
          model: ai.provider === selectedProvId ? ai.model : defaultModel
        })
      });
      const data = await res.json();
      if (data.success) {
        setAi(data.data);
        setApiKeyInput('');
        toast(`${selectedProvider?.name || selectedProvId} API key linked successfully!`, 'success');
      } else {
        toast(data.message || 'Failed to link API key', 'error');
      }
    } catch (err) {
      toast('Network error linking API key', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveKey = async () => {
    if (!window.confirm(`Are you sure you want to remove the API key for ${selectedProvider?.name || selectedProvId}?`)) return;
    setBusy(true);
    try {
      const res = await fetch(`${API}/ai/keys/${selectedProvId}`, {
        method: 'DELETE',
        headers: authHdr()
      });
      const data = await res.json();
      if (data.success) {
        setAi(data.data);
        toast(`API key for ${selectedProvider?.name || selectedProvId} removed`, 'success');
      } else {
        toast(data.message || 'Failed to remove API key', 'error');
      }
    } catch (err) {
      toast('Network error removing API key', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveIcon = async () => {
    setBusy(true);
    try {
      const res = await fetch(`${API}/ai`, {
        method: 'PUT',
        headers: authHdr(),
        body: JSON.stringify({
          icons: {
            [selectedProvId]: iconInput.trim()
          }
        })
      });
      const data = await res.json();
      if (data.success) {
        setAi(data.data);
        toast(`Icon for ${selectedProvider?.name || selectedProvId} updated successfully!`, 'success');
      } else {
        toast(data.message || 'Failed to update icon', 'error');
      }
    } catch (err) {
      toast('Network error updating icon', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleActivateProvider = async () => {
    if (!isKeyLinked) {
      toast(`You must link an API key for ${selectedProvider?.name} first.`, 'error');
      return;
    }
    setBusy(true);
    try {
      const defaultModel = selectedProvider?.models?.[0]?.id || '';
      const res = await fetch(`${API}/ai`, {
        method: 'PUT',
        headers: authHdr(),
        body: JSON.stringify({ provider: selectedProvId, model: defaultModel })
      });
      const data = await res.json();
      if (data.success) {
        setAi(data.data);
        toast(`Active AI provider changed to ${selectedProvider?.name}`, 'success');
      } else {
        toast(data.message || 'Failed to set active provider', 'error');
      }
    } catch (err) {
      toast('Network error setting active provider', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleActiveModelChange = async (e) => {
    const newModel = e.target.value;
    setBusy(true);
    try {
      const res = await fetch(`${API}/ai`, {
        method: 'PUT',
        headers: authHdr(),
        body: JSON.stringify({ provider: ai.provider, model: newModel })
      });
      const data = await res.json();
      if (data.success) {
        setAi(data.data);
        toast(`Active model set to ${newModel}`, 'success');
      } else {
        toast(data.message || 'Failed to update active model', 'error');
      }
    } catch (err) {
      toast('Network error changing model', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div style={{ marginBottom: 24 }}>
        <div className="adm-section-title">AI Provider & API Settings</div>
        <div className="adm-section-sub">Configure API keys, select active providers, and switch language models.</div>
      </div>

      {/* Active Provider Hero Card */}
      <div className="adm-card" style={{
        background: providerColors[ai.provider] || 'var(--adm-card)',
        marginBottom: 20,
        padding: '28px 24px',
        borderRadius: 16,
        color: '#fff',
        position: 'relative',
        overflow: 'hidden',
      }}>
        <div style={{ position: 'absolute', right: 20, top: 16, opacity: 0.18, pointerEvents: 'none' }}>
          {getProviderIcon(ai.provider, 64)}
        </div>
        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 2, opacity: 0.8, textTransform: 'uppercase', marginBottom: 8 }}>
          Active AI Provider
        </div>
        <div style={{ fontSize: 32, fontWeight: 800, marginBottom: 6 }}>
          {activeProvider?.name || ai.provider || 'Groq'}
        </div>
        <div style={{ fontSize: 14, opacity: 0.85, fontWeight: 500 }}>
          Model: <strong>{ai.model || 'openai/gpt-oss-120b'}</strong>
        </div>

        {/* Model Selection Dropdown for Active Provider */}
        {activeProvider && (
          <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 13, opacity: 0.9 }}>Change Model:</span>
            <select
              value={ai.model}
              onChange={handleActiveModelChange}
              disabled={busy}
              style={{
                background: 'rgba(255,255,255,0.15)',
                border: '1px solid rgba(255,255,255,0.25)',
                color: '#fff',
                fontSize: 13,
                fontWeight: 500,
                padding: '4px 10px',
                borderRadius: 6,
                outline: 'none',
                cursor: 'pointer'
              }}
            >
              {(activeProvider.models || []).map(m => (
                <option key={m.id} value={m.id} style={{ background: '#1a1a28', color: '#fff' }}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <div style={{
          display: 'inline-flex', alignItems: 'center', gap: 6,
          marginTop: 14, background: 'rgba(255,255,255,0.2)',
          borderRadius: 20, padding: '4px 14px', fontSize: 12, fontWeight: 600,
        }}>
          <span style={{ width: 7, height: 7, borderRadius: '50%', background: '#4ade80', display: 'inline-block' }} />
          ACTIVE & POWERING CHAT
        </div>
      </div>

      {/* Select Provider Grid */}
      <div style={{ marginTop: 24, marginBottom: 12, fontWeight: 600, fontSize: 14 }}>
        Configure Available Providers
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12, marginBottom: 20 }}>
        {(ai.allProviders || [
          { id: 'groq', name: 'Groq', models: [{ name: 'openai/gpt-oss-120b' }, { name: 'openai/gpt-oss-20b' }] },
          { id: 'openai', name: 'OpenAI', models: [{ name: 'gpt-4o' }, { name: 'gpt-4o-mini' }] },
          { id: 'anthropic', name: 'Anthropic', models: [{ name: 'claude-3.5-sonnet' }] },
        ]).map(p => {
          const hasKey = ai.apiKeys && !!ai.apiKeys[p.id];
          const isActive = p.id === ai.provider;
          return (
            <div
              key={p.id}
              onClick={() => setSelectedProvId(p.id)}
              className="adm-card"
              style={{
                padding: '16px',
                border: selectedProvId === p.id
                  ? '2px solid var(--adm-accent)'
                  : (isActive ? '2px solid rgba(34, 197, 94, 0.4)' : '2px solid transparent'),
                borderRadius: 12,
                cursor: 'pointer',
                transition: 'all 0.2s',
                background: selectedProvId === p.id ? 'rgba(124, 108, 252, 0.05)' : 'var(--adm-card)'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', color: selectedProvId === p.id ? 'var(--adm-accent2)' : 'inherit' }}>
                  {getProviderIcon(p.id, 18)}
                </span>
                <span style={{ fontWeight: 600, fontSize: 13.5 }}>{p.name}</span>
                {isActive && (
                  <span className="adm-ai-active-badge" style={{ marginLeft: 'auto' }}>ACTIVE</span>
                )}
              </div>
              <div style={{ fontSize: 11, color: 'var(--adm-dim)', marginBottom: 8 }}>
                {(p.models || []).map(m => m.shortName || m.name).slice(0, 3).join(' · ')}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, fontWeight: 500 }}>
                {hasKey ? (
                  <span style={{ color: 'var(--adm-green)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    ● Key Linked
                  </span>
                ) : (
                  <span style={{ color: 'var(--adm-dim)' }}>
                    ○ Unlinked
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Selected Provider Details & Key configuration */}
      {selectedProvider && (
        <div className="adm-card" style={{ padding: '24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
            <span style={{ display: 'inline-flex', color: 'var(--adm-accent2)' }}>
              {getProviderIcon(selectedProvider.id, 24)}
            </span>
            <div>
              <div style={{ fontWeight: 700, fontSize: 16 }}>Settings for {selectedProvider.name}</div>
              <div style={{ fontSize: 12, color: 'var(--adm-dim)' }}>Configure credentials and active settings below.</div>
            </div>
          </div>

          <div className="adm-field" style={{ marginBottom: 20 }}>
            <label className="adm-label">API Key Status</label>
            {isKeyLinked ? (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: 'rgba(255,255,255,0.03)', border: '1px solid var(--adm-border)', borderRadius: 8, padding: '10px 14px' }}>
                <span style={{ fontSize: 13, fontFamily: 'monospace', color: 'var(--adm-dim)' }}>
                  {maskedKey}
                </span>
                <button
                  className="adm-btn adm-btn-danger adm-btn-sm"
                  onClick={handleRemoveKey}
                  disabled={busy}
                >
                  Remove Key
                </button>
              </div>
            ) : (
              <div style={{ fontSize: 13, color: 'var(--adm-dim)', fontStyle: 'italic', padding: '6px 0' }}>
                No API Key currently configured. Link a key below to enable this provider.
              </div>
            )}
          </div>

          <div className="adm-field" style={{ marginBottom: 20 }}>
            <label className="adm-label" htmlFor="prov-icon-input">
              Provider Icon (Emoji, SVG markup, or Image URL)
            </label>
            <div style={{ display: 'flex', gap: 10 }}>
              <input
                id="prov-icon-input"
                className="adm-input"
                value={iconInput}
                onChange={e => setIconInput(e.target.value)}
                placeholder="zap, brain, bot, or <svg>..."
                disabled={busy}
                style={{ flex: 1 }}
              />
              <button
                className="adm-btn adm-btn-secondary"
                onClick={handleSaveIcon}
                disabled={busy}
              >
                Save Icon
              </button>
            </div>
          </div>

          <div className="adm-field" style={{ marginBottom: 20 }}>
            <label className="adm-label" htmlFor="api-key-input">
              {isKeyLinked ? 'Update / Change API Key' : 'Link API Key'}
            </label>
            <div style={{ display: 'flex', gap: 10 }}>
              <input
                id="api-key-input"
                className="adm-input"
                type="password"
                value={apiKeyInput}
                onChange={e => setApiKeyInput(e.target.value)}
                placeholder={selectedProvider.id === 'groq' ? 'Enter Groq API key (starts with gsk_...)' : 'Enter API Key...'}
                disabled={busy}
                style={{ flex: 1 }}
              />
              <button
                className="adm-btn adm-btn-primary"
                onClick={handleLinkKey}
                disabled={busy || !apiKeyInput.trim()}
              >
                {busy ? 'Saving...' : 'Link Key'}
              </button>
            </div>
            {selectedProvider.id === 'groq' && (
              <div style={{ marginTop: 6, fontSize: 11.5, color: 'var(--adm-dim)', display: 'flex', alignItems: 'center', gap: 4 }}>
                <Info size={12} />
                <span>
                  Get a free key from <a href="https://console.groq.com/keys" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--adm-accent2)', textDecoration: 'underline' }}>Groq Console</a>.
                </span>
              </div>
            )}
          </div>

          {/* Action buttons */}
          <div style={{ display: 'flex', gap: 10, borderTop: '1px solid var(--adm-border)', paddingTop: 20 }}>
            {selectedProvId !== ai.provider ? (
              <button
                className="adm-btn adm-btn-primary"
                onClick={handleActivateProvider}
                disabled={busy || !isKeyLinked}
              >
                Make Active Provider
              </button>
            ) : (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: 'var(--adm-green)' }}>
                <CheckCircle size={16} />
                <span>Currently Active provider powering TOM.AI chat</span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ══ RAG Tab ══════════════════════════════════════════════════════════ */
function RAGTab({ toast }) {
  const [rag, setRag] = useState({ enabled: false, source: '', chunkSize: 1000, overlap: 200 });
  const [busy, setBusy] = useState(false);
  useEffect(() => { fetch(`${API}/rag`, { headers: authHdr() }).then(r => r.json()).then(d => { if (d.success) setRag(d.data); }); }, []);
  const save = async () => { setBusy(true); await fetch(`${API}/rag`, { method: 'PUT', headers: authHdr(), body: JSON.stringify(rag) }); toast('RAG settings saved', 'success'); setBusy(false); };
  return (
    <div>
      <div className="adm-section-title">RAG — Knowledge Base</div>
      <div className="adm-section-sub">Configure Retrieval-Augmented Generation for TOM.AI</div>
      <div className="adm-card">
        <div className="adm-toggle-row">
          <div><div className="adm-toggle-label">Enable RAG</div><div className="adm-toggle-sub">Let TOM.AI query your knowledge base</div></div>
          <label className="adm-toggle">
            <input type="checkbox" checked={rag.enabled} onChange={e => setRag(r => ({ ...r, enabled: e.target.checked }))} />
            <div className="adm-toggle-track" /><div className="adm-toggle-thumb" />
          </label>
        </div>
        <div className="adm-field" style={{ marginTop: 16 }}><label className="adm-label">Knowledge Source URL / Path</label><input className="adm-input" value={rag.source} onChange={e => setRag(r => ({ ...r, source: e.target.value }))} placeholder="https://docs.example.com or /path/to/docs" /></div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div className="adm-field"><label className="adm-label">Chunk Size</label><input className="adm-input" type="number" value={rag.chunkSize} onChange={e => setRag(r => ({ ...r, chunkSize: +e.target.value }))} /></div>
          <div className="adm-field"><label className="adm-label">Overlap</label><input className="adm-input" type="number" value={rag.overlap} onChange={e => setRag(r => ({ ...r, overlap: +e.target.value }))} /></div>
        </div>
        <button className="adm-btn adm-btn-primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save RAG Config'}</button>
      </div>
    </div>
  );
}

/* ══ Profile Tab ══════════════════════════════════════════════════════ */
function ProfileTab({ toast }) {
  const [prof, setProf] = useState({ adminName: 'Admin', adminEmail: '', appName: 'TOM.AI' });
  const [pwd, setPwd] = useState({ current: '', next: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => { fetch(`${API}/profile`, { headers: authHdr() }).then(r => r.json()).then(d => { if (d.success) setProf(d.data); }); }, []);

  const saveProf = async () => { setBusy(true); await fetch(`${API}/profile`, { method: 'PUT', headers: authHdr(), body: JSON.stringify(prof) }); toast('Profile saved', 'success'); setBusy(false); };
  const changePwd = async () => {
    if (pwd.next !== pwd.confirm) { toast('Passwords do not match', 'error'); return; }
    setBusy(true);
    const r = await fetch(`${API}/change-password`, { method: 'PUT', headers: authHdr(), body: JSON.stringify({ currentPassword: pwd.current, newPassword: pwd.next }) });
    const d = await r.json(); if (d.success) { toast('Password changed', 'success'); setPwd({ current: '', next: '', confirm: '' }); } else toast(d.message, 'error');
    setBusy(false);
  };

  return (
    <div>
      <div className="adm-section-title">Admin Profile</div>
      <div className="adm-section-sub">Update your admin details and app branding</div>
      <div className="adm-card" style={{ marginBottom: 16 }}>
        <div style={{ fontWeight: 600, marginBottom: 14 }}>Profile Info</div>
        <div className="adm-field"><label className="adm-label">Admin Name</label><input className="adm-input" value={prof.adminName} onChange={e => setProf(p => ({ ...p, adminName: e.target.value }))} /></div>
        <div className="adm-field"><label className="adm-label">Email</label><input className="adm-input" type="email" value={prof.adminEmail} onChange={e => setProf(p => ({ ...p, adminEmail: e.target.value }))} /></div>
        <div className="adm-field"><label className="adm-label">App Name</label><input className="adm-input" value={prof.appName} onChange={e => setProf(p => ({ ...p, appName: e.target.value }))} /></div>
        <button className="adm-btn adm-btn-primary" onClick={saveProf} disabled={busy}>Save Profile</button>
      </div>
      <div className="adm-card">
        <div style={{ fontWeight: 600, marginBottom: 14 }}>Change Password</div>
        <div className="adm-field"><label className="adm-label">Current Password</label><input className="adm-input" type="password" value={pwd.current} onChange={e => setPwd(p => ({ ...p, current: e.target.value }))} /></div>
        <div className="adm-field"><label className="adm-label">New Password</label><input className="adm-input" type="password" value={pwd.next} onChange={e => setPwd(p => ({ ...p, next: e.target.value }))} /></div>
        <div className="adm-field"><label className="adm-label">Confirm Password</label><input className="adm-input" type="password" value={pwd.confirm} onChange={e => setPwd(p => ({ ...p, confirm: e.target.value }))} /></div>
        <button className="adm-btn adm-btn-secondary" onClick={changePwd} disabled={busy}>Change Password</button>
      </div>
    </div>
  );
}

/* ══ Users Tab ═══════════════════════════════════════════════════════ */
const USER_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'online', label: 'Online' },
  { id: 'today', label: 'Active 24h' },
  { id: '7d', label: 'Active 7d' },
  { id: 'inactive', label: 'Inactive' },
];

function UsersTab({ toast }) {
  const [users, setUsers] = useState([]);
  const [stats, setStats] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState({ key: 'lastSeen', dir: -1 });

  const load = async (notify = false) => {
    setLoading(true); setError('');
    try {
      const { users: u, stats: s } = await fetchUsers();
      setUsers(u); setStats(s);
      if (notify) toast('User list refreshed', 'success');
    } catch (e) {
      setError(e.message);
    }
    setLoading(false);
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, []);

  const now = Date.now();
  const age = (d) => (d ? now - new Date(d).getTime() : Infinity);
  const q = query.trim().toLowerCase();

  const rows = users
    .filter((u) => !q || (u.name || '').toLowerCase().includes(q) || (u.email || '').toLowerCase().includes(q))
    .filter((u) => {
      const a = age(u.lastSeen);
      switch (filter) {
        case 'online': return a <= 5 * MIN;
        case 'today': return a <= DAY;
        case '7d': return a <= 7 * DAY;
        case 'inactive': return a > 7 * DAY;
        default: return true;
      }
    })
    .sort((a, b) => {
      const { key, dir } = sort;
      if (key === 'name') return dir * (a.name || a.email).localeCompare(b.name || b.email);
      const av = a[key] ? new Date(a[key]).getTime() : 0;
      const bv = b[key] ? new Date(b[key]).getTime() : 0;
      return dir * (av - bv);
    });

  const sortBy = (key) => setSort((s) => (s.key === key ? { key, dir: -s.dir } : { key, dir: key === 'name' ? 1 : -1 }));
  const arrow = (key) => (sort.key === key ? (sort.dir === 1 ? ' ↑' : ' ↓') : '');

  return (
    <div>
      <div className="adm-section-head">
        <div>
          <div className="adm-section-title">Users</div>
          <div className="adm-section-sub">Everyone who has signed up for TOM.AI and when they were last active.</div>
        </div>
        <button className="adm-btn adm-btn-secondary adm-btn-sm" onClick={() => load(true)} disabled={loading}>
          <RefreshCw size={13} /> Refresh
        </button>
      </div>

      <div className="adm-stats">
        <StatCard label="Total users" value={stats.total} icon={<Users />} loading={loading} />
        <StatCard label="Online now" value={stats.onlineNow} icon={<Activity />} hint="Active in last 5 min" loading={loading} />
        <StatCard label="Active today" value={stats.activeToday} icon={<MessageSquare />} hint="Last 24 hours" loading={loading} />
        <StatCard label="New this week" value={stats.new7d} icon={<UserPlus />} hint="Signed up in 7 days" loading={loading} />
      </div>

      <div className="adm-toolbar">
        <div className="adm-search">
          <Search />
          <input className="adm-input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or email…" />
        </div>
        <div className="adm-segment">
          {USER_FILTERS.map((f) => (
            <button key={f.id} className={filter === f.id ? 'active' : ''} onClick={() => setFilter(f.id)}>{f.label}</button>
          ))}
        </div>
      </div>

      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr>
              <th className="sortable" onClick={() => sortBy('name')}>User{arrow('name')}</th>
              <th>Status</th>
              <th className="sortable" onClick={() => sortBy('lastSeen')}>Last active{arrow('lastSeen')}</th>
              <th className="sortable" onClick={() => sortBy('lastLogin')}>Last login{arrow('lastLogin')}</th>
              <th className="sortable" onClick={() => sortBy('createdAt')}>Joined{arrow('createdAt')}</th>
              <th>Sign-in</th>
            </tr>
          </thead>
          <tbody>
            {loading && users.length === 0 && [0, 1, 2, 3].map((i) => (
              <tr key={i}>{[160, 90, 90, 90, 80, 60].map((w, j) => <td key={j}><div className="adm-skeleton" style={{ width: w }} /></td>)}</tr>
            ))}
            {!loading && rows.map((u) => (
              <tr key={u.id}>
                <td>
                  <div className="adm-user-cell">
                    <Avatar user={u} />
                    <div style={{ minWidth: 0 }}>
                      <div className="adm-user-name">{u.name || u.email.split('@')[0]}</div>
                      <div className="adm-user-email">{u.email}</div>
                    </div>
                  </div>
                </td>
                <td>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <PresencePill lastSeen={u.lastSeen} />
                    {u.accountStatus === 'inactive' && <span className="adm-pill warn">Disabled</span>}
                  </div>
                </td>
                <td>
                  <div className="adm-time-main">{timeAgo(u.lastSeen)}</div>
                  <div className="adm-time-sub">{fmtDateTime(u.lastSeen)}</div>
                </td>
                <td>
                  <div className="adm-time-main">{timeAgo(u.lastLogin)}</div>
                  <div className="adm-time-sub">{fmtDateTime(u.lastLogin)}</div>
                </td>
                <td className="num">{fmtDate(u.createdAt)}</td>
                <td>
                  {u.signupMethod === 'google'
                    ? <span className="adm-pill google">Google</span>
                    : <span className="adm-pill">{u.emailVerified ? 'Email · verified' : 'Email'}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && error && <div className="adm-empty">{error}</div>}
        {!loading && !error && rows.length === 0 && (
          <div className="adm-empty">
            <Users /><div>{users.length === 0 ? 'No users have signed up yet.' : 'No users match this search or filter.'}</div>
          </div>
        )}
      </div>
      {!loading && rows.length > 0 && (
        <div style={{ fontSize: 12, color: 'var(--adm-dim)', marginTop: 10 }}>
          Showing {rows.length} of {users.length} users
        </div>
      )}
    </div>
  );
}

/* ══ Dashboard ═══════════════════════════════════════════════════════ */
function StatCard({ label, value, icon, hint, small, loading }) {
  return (
    <div className="adm-stat-card">
      <div className="adm-stat-top">
        <span className="adm-stat-label">{label}</span>
        <span className="adm-stat-icon">{icon}</span>
      </div>
      {loading
        ? <div className="adm-skeleton" style={{ width: 60, height: 22 }} />
        : <div className={`adm-stat-num ${small ? 'sm' : ''}`}>{value ?? '—'}</div>}
      {hint && <div className="adm-stat-hint">{hint}</div>}
    </div>
  );
}

function DashboardTab({ goTo }) {
  const [cfg, setCfg] = useState({ mcps: 0, ai: '', model: '', aiKeys: 0 });
  const [users, setUsers] = useState([]);
  const [ustats, setUstats] = useState({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.allSettled([
      fetch(`${API}/mcps`, { headers: authHdr() }).then((r) => r.json()),
      fetch(`${API}/ai`, { headers: authHdr() }).then((r) => r.json()),
      fetchUsers(),
    ]).then(([m, a, u]) => {
      const md = m.status === 'fulfilled' ? m.value : {};
      const ad = a.status === 'fulfilled' ? a.value : {};
      setCfg({
        mcps: md.data?.length || 0,
        ai: ad.data?.provider || '',
        model: ad.data?.model || '',
        aiKeys: Object.keys(ad.data?.apiKeys || {}).length,
      });
      if (u.status === 'fulfilled') { setUsers(u.value.users); setUstats(u.value.stats); }
      setLoading(false);
    });
  }, []);

  const recent = [...users]
    .filter((u) => u.lastSeen)
    .sort((a, b) => new Date(b.lastSeen) - new Date(a.lastSeen))
    .slice(0, 6);

  return (
    <div>
      <div className="adm-section-title">Overview</div>
      <div className="adm-section-sub">How TOM.AI is doing right now.</div>

      <div className="adm-stats">
        <StatCard label="Total users" value={ustats.total} icon={<Users />} hint={`${ustats.new7d ?? 0} new this week`} loading={loading} />
        <StatCard label="Active today" value={ustats.activeToday} icon={<Activity />} hint={`${ustats.onlineNow ?? 0} online now`} loading={loading} />
        <StatCard label="MCP integrations" value={cfg.mcps} icon={<Plug />} hint={`${cfg.aiKeys} AI key${cfg.aiKeys === 1 ? '' : 's'} linked`} loading={loading} />
        <StatCard label="Active model" value={cfg.model || '—'} icon={<Brain />} hint={cfg.ai ? `via ${cfg.ai}` : undefined} small loading={loading} />
      </div>

      <div className="adm-grid-2">
        <div className="adm-card">
          <div className="adm-card-head">
            <div className="adm-card-title">Recently active users</div>
            <button className="adm-link-btn" onClick={() => goTo('users')}>View all <ChevronRight size={13} /></button>
          </div>
          {loading ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {[0, 1, 2].map((i) => <div key={i} className="adm-skeleton" style={{ width: `${80 - i * 15}%` }} />)}
            </div>
          ) : recent.length === 0 ? (
            <div className="adm-empty" style={{ padding: '24px 0' }}>No user activity yet.</div>
          ) : (
            <div className="adm-recent-list">
              {recent.map((u) => (
                <div className="adm-recent-row" key={u.id}>
                  <Avatar user={u} size="sm" />
                  <div style={{ minWidth: 0 }}>
                    <div className="adm-user-name" style={{ fontSize: 13 }}>{u.name || u.email.split('@')[0]}</div>
                    <div className="adm-user-email">{u.email}</div>
                  </div>
                  <div className="adm-recent-meta"><PresencePill lastSeen={u.lastSeen} /></div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="adm-card">
          <div className="adm-card-head"><div className="adm-card-title">Quick guide</div></div>
          <div className="adm-guide-row"><Users /><span><strong>Users</strong> — see who signed up, their email, and when they were last active.</span></div>
          <div className="adm-guide-row"><Plug /><span><strong>MCPs</strong> — add or remove integrations like Gmail, Drive and Slack.</span></div>
          <div className="adm-guide-row"><Brain /><span><strong>AI Models</strong> — link provider API keys and choose the model that powers chat.</span></div>
          <div className="adm-guide-row"><Database /><span><strong>Knowledge Base</strong> — let TOM.AI reference your documents (RAG).</span></div>
          <div className="adm-guide-row"><UserIcon /><span><strong>Profile</strong> — update admin details and password.</span></div>
        </div>
      </div>
    </div>
  );
}

/* ══ Main Admin Panel ════════════════════════════════════════════════ */
const NAV = [
  {
    group: 'General',
    items: [
      { id: 'dashboard', label: 'Overview', sub: 'Usage and system status at a glance', icon: <LayoutDashboard size={16} /> },
      { id: 'users', label: 'Users', sub: 'Registered users and their activity', icon: <Users size={16} /> },
    ],
  },
  {
    group: 'Configuration',
    items: [
      { id: 'ai', label: 'AI Models', sub: 'Providers, API keys and the active model', icon: <Brain size={16} /> },
      { id: 'mcps', label: 'MCPs', sub: 'Connected app integrations', icon: <Plug size={16} /> },
      { id: 'rag', label: 'Knowledge Base', sub: 'Retrieval-augmented generation settings', icon: <Database size={16} /> },
    ],
  },
  {
    group: 'Account',
    items: [
      { id: 'profile', label: 'Profile', sub: 'Admin details and password', icon: <UserIcon size={16} /> },
    ],
  },
];
const TABS = NAV.flatMap((g) => g.items);

export default function AdminPanel() {
  const navigate = useNavigate();
  const [authed, setAuthed] = useState(!!getToken());
  const [tab, setTab] = useState('dashboard');
  const [toast, setToast] = useState(null);

  const showToast = (msg, type = 'success') => setToast({ msg, type, key: Date.now() });
  const logout = () => { localStorage.removeItem('tom_admin_token'); setAuthed(false); };

  if (!authed) return <LoginScreen onLogin={() => setAuthed(true)} />;

  const tabMap = {
    dashboard: <DashboardTab goTo={setTab} />,
    users: <UsersTab toast={showToast} />,
    mcps: <MCPsTab toast={showToast} />,
    ai: <AITab toast={showToast} />,
    rag: <RAGTab toast={showToast} />,
    profile: <ProfileTab toast={showToast} />,
  };
  const cur = TABS.find((t) => t.id === tab) || TABS[0];

  const navButton = (t) => (
    <button key={t.id} className={`adm-nav-item ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
      {t.icon} {t.label}
    </button>
  );

  return (
    <div className="adm-root">
      <aside className="adm-sidebar">
        <div className="adm-sidebar-logo">
          <span className="adm-sidebar-logo-mark"><CatLogo size={24} /></span>
          <span className="adm-sidebar-logo-text">TOM.AI</span>
          <span className="adm-sidebar-logo-badge">ADMIN</span>
        </div>
        <nav className="adm-nav">
          {NAV.map((g) => (
            <React.Fragment key={g.group}>
              <div className="adm-nav-group">{g.group}</div>
              {g.items.map(navButton)}
            </React.Fragment>
          ))}
        </nav>
        <div className="adm-sidebar-footer">
          <div className="adm-admin-chip">
            <span className="adm-avatar sm" style={{ background: 'var(--adm-accent)' }}>A</span>
            <div>
              <div className="adm-admin-chip-name">Administrator</div>
              <div className="adm-admin-chip-role">Full access</div>
            </div>
          </div>
          <button className="adm-logout-btn" onClick={logout}>
            <LogOut size={14} /> Log out
          </button>
        </div>
      </aside>

      <div className="adm-main">
        <header className="adm-topbar">
          <div>
            <div className="adm-topbar-title">{cur.icon} {cur.label}</div>
            <div className="adm-topbar-sub">{cur.sub}</div>
          </div>
          <div className="adm-topbar-right">
            <span className="adm-live-pill"><span className="adm-status-dot" /> Live</span>
            <button className="adm-open-chat" onClick={() => navigate('/chat')} title="Go to the TOM.AI chatbot">
              <MessageSquare /> <span>Open Chat</span> <ArrowUpRight />
            </button>
          </div>
        </header>

        <nav className="adm-mobile-nav">
          {TABS.map(navButton)}
          <button className="adm-nav-item" onClick={logout}><LogOut size={16} /> Log out</button>
        </nav>

        <main className="adm-content">{tabMap[tab]}</main>
      </div>

      {toast && <Toast key={toast.key} msg={toast.msg} type={toast.type} onDone={() => setToast(null)} />}
    </div>
  );
}
