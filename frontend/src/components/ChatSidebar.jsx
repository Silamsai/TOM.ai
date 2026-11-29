import React, { useState, useEffect, useCallback } from 'react';
import { Search } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { getAllSessions, createSession, deleteSession, setCurrentId, getCurrentId, renameSession } from '../utils/chatSessions';
import {
  getGoogleConnectUrl, getUserIntegrations,
  revokeGmailAccess, revokeCalendarAccess, revokeTasksAccess, revokeDriveAccess, revokeAllGoogle,
  getConnectorStatus, getConnectorConnectUrl, disconnectConnector, deleteChatConversation
} from '../services/api';
import { getUser, getGuestProfile, getToken } from '../utils/storage';
import {
  IconTrash, IconClose, IconPencil,
  IconConnect, IconPlug, IconLock, IconCheck, IconLoader,
} from './icons/UiIcons';
import { SiGmail, SiGooglecalendar, SiGoogletasks, SiGoogledrive, SiNotion, SiGithub } from 'react-icons/si';
import { FaSlack } from 'react-icons/fa';
import { FcGoogle } from 'react-icons/fc';
import '../styles/sidebar.css';

/* ── Google Services (one Google OAuth grants all of these) ── */
const GOOGLE_APPS = [
  { id: 'gmail', name: 'Gmail', desc: 'Read & search your emails', service: 'gmail', Icon: SiGmail, color: '#EA4335' },
  { id: 'calendar', name: 'Google Calendar', desc: 'Read & create calendar events', service: 'calendar', Icon: SiGooglecalendar, color: '#4285F4' },
  { id: 'tasks', name: 'Google Tasks', desc: 'Manage your task lists', service: 'tasks', Icon: SiGoogletasks, color: '#2684FC' },
  { id: 'drive', name: 'Google Drive', desc: 'Search & read your Docs, Sheets and files', service: 'drive', Icon: SiGoogledrive, color: '#1FA463' },
];

/* ── Third-party connectors (each has its own OAuth consent) ── */
const THIRD_PARTY_APPS = [
  { id: 'github', name: 'GitHub', desc: 'Repos, issues, PRs & code (read-only)', Icon: SiGithub, color: '#181717' },
  { id: 'notion', name: 'Notion', desc: 'Search & read the pages you share', Icon: SiNotion, color: '#000000' },
  { id: 'slack', name: 'Slack', desc: 'Search & read channel messages', Icon: FaSlack, color: '#4A154B' },
];

const matchesSearch = (app, q) => {
  if (!q) return true;
  const s = q.toLowerCase();
  return app.name.toLowerCase().includes(s) || app.desc.toLowerCase().includes(s);
};

/* ── Connect apps modal ── */
export const ConnectModal = ({ onClose }) => {
  const isAuthenticated = !!getToken();
  const [integrations, setIntegrations] = useState({ gmail: false, calendar: false, tasks: false, drive: false });
  const [connectors, setConnectors] = useState({});
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [connecting, setConnecting] = useState(null);   // 'google' | connector id
  const [disconnecting, setDisconnecting] = useState(null); // service / connector id / 'all'
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState('');

  const loadStatus = useCallback(() => {
    if (!isAuthenticated) {
      setLoadingStatus(false);
      return Promise.resolve();
    }
    return Promise.all([
      getUserIntegrations()
        .then(res => {
          const d = res.data?.data?.integrations;
          if (d) {
            setIntegrations({
              gmail: !!d.gmail?.connected,
              calendar: !!d.calendar?.connected,
              tasks: !!d.tasks?.connected,
              drive: !!d.drive?.connected,
            });
          }
        })
        .catch(() => { }),
      getConnectorStatus()
        .then(res => setConnectors(res.data?.data || {}))
        .catch(() => { }),
    ]).finally(() => setLoadingStatus(false));
  }, [isAuthenticated]);

  // Fetch real status on mount (also picks up a just-finished connect flow)
  useEffect(() => {
    localStorage.removeItem('tom_google_connect_success');
    localStorage.removeItem('tom_connector_success');
    loadStatus();
  }, [loadStatus]);

  const googleConnectedCount = GOOGLE_APPS.filter(a => integrations[a.service]).length;
  const allGoogleConnected = googleConnectedCount === GOOGLE_APPS.length;
  const anyGoogleConnected = googleConnectedCount > 0;

  const handleConnectGoogle = async () => {
    if (!isAuthenticated) {
      setNotice('Please sign in to connect your apps.');
      return;
    }
    setConnecting('google');
    try {
      const res = await getGoogleConnectUrl();
      const authUrl = res.data?.data?.authUrl;
      if (authUrl) {
        localStorage.setItem('tom_connect_pending', 'true');
        window.location.href = authUrl;
      }
    } catch {
      setNotice('Could not reach the backend. Make sure it is running.');
      setConnecting(null);
    }
  };

  const revokeMap = {
    gmail: revokeGmailAccess,
    calendar: revokeCalendarAccess,
    tasks: revokeTasksAccess,
    drive: revokeDriveAccess,
  };

  const handleDisconnect = async (serviceKey) => {
    setDisconnecting(serviceKey);
    try {
      await revokeMap[serviceKey]();
      setIntegrations(prev => ({ ...prev, [serviceKey]: false }));
    } catch {
      setNotice('Failed to disconnect. Please try again.');
    } finally {
      setDisconnecting(null);
    }
  };

  const handleDisconnectAll = async () => {
    setDisconnecting('all');
    try {
      await revokeAllGoogle();
      setIntegrations({ gmail: false, calendar: false, tasks: false, drive: false });
    } catch {
      setNotice('Failed to disconnect. Please try again.');
    } finally {
      setDisconnecting(null);
    }
  };

  const handleConnectConnector = async (app) => {
    if (!isAuthenticated) {
      setNotice('Please sign in to connect your apps.');
      return;
    }
    setConnecting(app.id);
    setNotice('');
    try {
      const res = await getConnectorConnectUrl(app.id);
      const authUrl = res.data?.data?.authUrl;
      if (authUrl) {
        localStorage.setItem('tom_connector_pending', app.id);
        window.location.href = authUrl;
        return;
      }
      setConnecting(null);
    } catch (err) {
      setNotice(err.response?.data?.message || `Could not start the ${app.name} connection.`);
      setConnecting(null);
    }
  };

  const handleDisconnectConnector = async (app) => {
    setDisconnecting(app.id);
    try {
      await disconnectConnector(app.id);
      setConnectors(prev => ({ ...prev, [app.id]: { ...(prev[app.id] || {}), connected: false, account: null } }));
    } catch {
      setNotice(`Failed to disconnect ${app.name}. Please try again.`);
    } finally {
      setDisconnecting(null);
    }
  };

  const renderAppIcon = (app) => {
    const BrandIcon = app.Icon || IconPlug;
    return (
      <span className="mcp-brand-tile" aria-hidden="true">
        <BrandIcon size={20} color={app.Icon ? app.color : undefined} />
      </span>
    );
  };

  const visibleGoogle = GOOGLE_APPS.filter(a => matchesSearch(a, search));
  const visibleThirdParty = THIRD_PARTY_APPS.filter(a => matchesSearch(a, search));
  const nothingFound = visibleGoogle.length === 0 && visibleThirdParty.length === 0;

  return (
    <div className="mcp-overlay" onClick={onClose}>
      <div className="mcp-modal" onClick={e => e.stopPropagation()}>
        <div className="mcp-header">
          <div className="mcp-title">
            <img src="/images/logo.png" alt="tom.ai" width="22" height="22" style={{ borderRadius: '6px', objectFit: 'contain' }} />
            <span>Connect</span>
          </div>
          <button className="mcp-close" onClick={onClose} aria-label="Close modal"><IconClose /></button>
        </div>

        <p className="mcp-desc">
          Link your apps to tom.ai. You choose what each app shares, access is read-only, and the assistant only looks things up when you ask.
        </p>

        <div className="mcp-search">
          <Search size={15} className="mcp-search-icon" aria-hidden="true" />
          <input
            type="text"
            className="mcp-search-input"
            placeholder="Search apps…"
            value={search}
            onChange={e => setSearch(e.target.value)}
            aria-label="Search apps"
            autoFocus
          />
          {search && (
            <button className="mcp-search-clear" onClick={() => setSearch('')} aria-label="Clear search">
              <IconClose />
            </button>
          )}
        </div>

        {notice && (
          <div className="mcp-auth-notice" role="status">
            <IconLock size={13} />
            <span>{notice}</span>
          </div>
        )}

        {!isAuthenticated && (
          <div className="mcp-auth-notice">
            <IconLock size={13} />
            <span>Sign in to connect your apps and enable integrations.</span>
          </div>
        )}

        {loadingStatus ? (
          <div className="mcp-loading-status">
            <IconLoader size={14} /> Loading connection status…
          </div>
        ) : (
          <>
            {/* ── Google Services Section ── */}
            {visibleGoogle.length > 0 && (
              <>
                <div className="mcp-section-label">
                  <FcGoogle size={14} style={{ flexShrink: 0 }} />
                  <span>Google Services</span>
                  {anyGoogleConnected && (
                    <button className="mcp-disconnect-all" onClick={handleDisconnectAll} disabled={disconnecting === 'all'}>
                      {disconnecting === 'all' ? 'Disconnecting…' : 'Disconnect All'}
                    </button>
                  )}
                </div>

                {isAuthenticated && !allGoogleConnected && !search && (
                  <button
                    className="mcp-connect-google-btn"
                    onClick={handleConnectGoogle}
                    disabled={connecting === 'google'}
                  >
                    {connecting === 'google' ? (
                      <span className="mcp-btn-inner"><IconLoader size={14} /> Redirecting to Google…</span>
                    ) : (
                      <span className="mcp-btn-inner">
                        <FcGoogle size={16} style={{ flexShrink: 0 }} />
                        Connect Google Account
                      </span>
                    )}
                  </button>
                )}

                <div className="mcp-apps">
                  {visibleGoogle.map(app => {
                    const isConn = integrations[app.service];
                    const isDisc = disconnecting === app.service;
                    return (
                      <div key={app.id} className={`mcp-app ${isConn ? 'mcp-app-connected' : ''}`}>
                        <span className="mcp-app-icon">{renderAppIcon(app)}</span>
                        <div className="mcp-app-info">
                          <span className="mcp-app-name">{app.name}</span>
                          <div className="mcp-app-desc">{app.desc}</div>
                        </div>
                        {isConn ? (
                          <button
                            className="mcp-connect-btn connected"
                            onClick={() => handleDisconnect(app.service)}
                            disabled={isDisc}
                            title="Click to disconnect"
                          >
                            <span className="mcp-btn-inner">
                              {isDisc ? <><IconLoader size={12} /> …</> : <><IconCheck size={12} /> Connected</>}
                            </span>
                          </button>
                        ) : (
                          <button
                            className="mcp-connect-btn"
                            onClick={handleConnectGoogle}
                            disabled={connecting === 'google' || !isAuthenticated}
                            title={isAuthenticated ? 'Connect via Google' : 'Sign in first'}
                          >
                            <span className="mcp-btn-inner"><IconConnect size={12} /> Connect</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {/* ── Third-Party Section ── */}
            {visibleThirdParty.length > 0 && (
              <>
                <div className="mcp-section-label" style={{ marginTop: visibleGoogle.length ? '20px' : 0 }}>
                  <IconPlug size={13} />
                  <span>Third-Party Apps</span>
                </div>

                <div className="mcp-apps">
                  {visibleThirdParty.map(app => {
                    const st = connectors[app.id] || {};
                    const isConn = !!st.connected;
                    const isBusy = connecting === app.id || disconnecting === app.id;
                    const notConfigured = st.configured === false;
                    return (
                      <div key={app.id} className={`mcp-app ${isConn ? 'mcp-app-connected' : ''} ${notConfigured && !isConn ? 'mcp-app-coming-soon' : ''}`}>
                        <span className="mcp-app-icon">{renderAppIcon(app)}</span>
                        <div className="mcp-app-info">
                          <span className="mcp-app-name">
                            {app.name}
                            {notConfigured && !isConn && <span className="mcp-coming-soon-badge">Setup needed</span>}
                          </span>
                          <div className="mcp-app-desc">
                            {isConn && st.account ? `Connected as ${st.account}` : app.desc}
                          </div>
                        </div>
                        {isConn ? (
                          <button
                            className="mcp-connect-btn connected"
                            onClick={() => handleDisconnectConnector(app)}
                            disabled={isBusy}
                            title="Click to disconnect"
                          >
                            <span className="mcp-btn-inner">
                              {isBusy ? <><IconLoader size={12} /> …</> : <><IconCheck size={12} /> Connected</>}
                            </span>
                          </button>
                        ) : (
                          <button
                            className={`mcp-connect-btn ${notConfigured ? 'mcp-btn-disabled' : ''}`}
                            onClick={() => handleConnectConnector(app)}
                            disabled={isBusy || !isAuthenticated || notConfigured}
                            title={notConfigured ? `Add ${app.id.toUpperCase()}_CLIENT_ID and ${app.id.toUpperCase()}_CLIENT_SECRET to the backend to enable` : `Connect ${app.name}`}
                          >
                            <span className="mcp-btn-inner">
                              {isBusy ? <><IconLoader size={12} /> Redirecting…</> : <><IconConnect size={12} /> Connect</>}
                            </span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {nothingFound && (
              <div className="mcp-empty-search">No apps match “{search}”.</div>
            )}
          </>
        )}

        <p className="mcp-note">
          <IconLock size={12} />
          <span>Connections stay on your account. tom.ai only reads what you approve, and you can disconnect anytime.</span>
        </p>
      </div>
    </div>
  );
};

/* ── Main Sidebar (ChatGPT-style) ── */
const ChatSidebar = ({ isOpen, onClose, onSessionChange, onNewChat, isAuthenticated, userName }) => {
  const location = useLocation();
  const [, forceUpdate] = useState(0);
  const [connectOpen, setConnectOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [editingSessionId, setEditingSessionId] = useState(null);
  const [editTitleText, setEditTitleText] = useState('');
  const [showMore, setShowMore] = useState(false);

  const user = getUser();
  const guest = getGuestProfile();

  const initials = ((user?.name || guest?.name || 'G')
    .split(' ').map(w => w[0]).join('').toUpperCase().substring(0, 2));

  const refresh = () => forceUpdate(n => n + 1);
  const sessions = getAllSessions();
  const currentId = getCurrentId();

  const filteredSessions = searchQuery.trim()
    ? sessions.filter(s => s.title?.toLowerCase().includes(searchQuery.toLowerCase()))
    : sessions;

  const handleNew = () => {
    const s = createSession(); refresh(); onNewChat(s);
    if (window.innerWidth < 1024) onClose();
  };

  const handleSelect = (id) => {
    setCurrentId(id); refresh(); onSessionChange(id);
    if (window.innerWidth < 1024) onClose();
  };

  const handleDelete = (e, id) => {
    e.stopPropagation();
    deleteSession(id);
    refresh();
    if (isAuthenticated) deleteChatConversation(id).catch(() => { });
    if (id === currentId) {
      const rest = getAllSessions();
      if (rest.length > 0) { setCurrentId(rest[0].id); onSessionChange(rest[0].id); }
      else { const s = createSession(); onNewChat(s); }
    }
  };

  const handleStartRename = (e, session) => {
    e.stopPropagation();
    setEditingSessionId(session.id);
    setEditTitleText(session.title);
  };

  const handleRenameSubmit = (id) => {
    if (editTitleText.trim()) { renameSession(id, editTitleText.trim()); refresh(); }
    setEditingSessionId(null);
  };

  const handleRenameKeyDown = (e, id) => {
    if (e.key === 'Enter') handleRenameSubmit(id);
    else if (e.key === 'Escape') setEditingSessionId(null);
  };

  return (
    <>
      {isOpen && window.innerWidth < 1024 && (
        <div className="sidebar-backdrop" onClick={onClose} aria-hidden="true" />
      )}

      <aside className={`chat-sidebar ${isOpen ? 'open' : ''}`} aria-label="Chat navigation">

        {/* ── TOP: brand + collapse btn ── */}
        <div className="sidebar-top-bar">
          <div className="sidebar-brand">
            <img src="/images/logo.png" alt="tom.ai" width="22" height="22" style={{ borderRadius: '6px', objectFit: 'contain' }} />
            <span>tom.ai</span>
          </div>
          <button className="sidebar-icon-btn sidebar-collapse-btn" onClick={onClose} title="Close sidebar" aria-label="Close sidebar">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <line x1="9" y1="3" x2="9" y2="21" />
            </svg>
          </button>
        </div>

        {/* ── NEW CHAT button ── */}
        <button id="sidebar-new-chat" className="sidebar-new-btn" onClick={handleNew}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 20h9" /><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
          </svg>
          New chat
        </button>

        {/* ── PRIMARY NAV ITEMS ── */}
        <nav className="sidebar-nav-list">
          <button
            className="sidebar-nav-item"
            onClick={() => setShowSearch(v => !v)}
            title="Search chats"
          >
            <span className="sidebar-nav-icon">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
            </span>
            <span className="sidebar-nav-label">Search chats</span>
          </button>

          {showSearch && (
            <div className="sidebar-search-box">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                type="text"
                placeholder="Search your chats..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                autoFocus
                className="sidebar-search-input"
              />
              {searchQuery && (
                <button onClick={() => setSearchQuery('')} className="sidebar-search-clear">
                  <IconClose />
                </button>
              )}
            </div>
          )}

          <Link
            to="/todos"
            className={`sidebar-nav-item${location.pathname === '/todos' ? ' active' : ''}`}
            onClick={() => { if (window.innerWidth < 1024) onClose(); }}
            title="Tasks"
          >
            <span className="sidebar-nav-icon">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="18" height="18" rx="3" /><path d="M9 12l2 2 4-4" />
              </svg>
            </span>
            <span className="sidebar-nav-label">Tasks</span>
          </Link>

          <Link
            to="/image-gen"
            className={`sidebar-nav-item${location.pathname === '/image-gen' ? ' active' : ''}`}
            onClick={() => { if (window.innerWidth < 1024) onClose(); }}
            title="Image Generator"
          >
            <span className="sidebar-nav-icon">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><polyline points="21 15 16 10 5 21" />
              </svg>
            </span>
            <span className="sidebar-nav-label">Image Gen</span>
          </Link>

          <button
            className="sidebar-nav-item"
            onClick={() => setConnectOpen(true)}
            title="Connect apps"
          >
            <span className="sidebar-nav-icon">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="3" width="20" height="14" rx="2" /><path d="M8 21h8M12 17v4" />
              </svg>
            </span>
            <span className="sidebar-nav-label">Apps</span>
          </button>

          {showMore && (
            <>
              <button
                className="sidebar-nav-item"
                onClick={() => setConnectOpen(true)}
                title="Connect integrations"
              >
                <span className="sidebar-nav-icon">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                  </svg>
                </span>
                <span className="sidebar-nav-label">Connect</span>
              </button>
            </>
          )}

          <button
            className="sidebar-nav-item sidebar-nav-more"
            onClick={() => setShowMore(v => !v)}
            title={showMore ? 'Show less' : 'More options'}
          >
            <span className="sidebar-nav-icon">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                <circle cx="5" cy="12" r="1.5" /><circle cx="12" cy="12" r="1.5" /><circle cx="19" cy="12" r="1.5" />
              </svg>
            </span>
            <span className="sidebar-nav-label">{showMore ? 'Less' : 'More'}</span>
          </button>
        </nav>

        <div className="sidebar-divider" />

        {/* ── RECENTS ── */}
        <div className="sidebar-section-label">Recents</div>
        <div className="sidebar-sessions" role="list">
          {filteredSessions.length === 0 ? (
            <p className="sidebar-empty">
              {searchQuery ? 'No chats found.' : 'No chats yet.\nStart a conversation!'}
            </p>
          ) : filteredSessions.map(s => (
            <div
              key={s.id}
              role="listitem"
              className={`sidebar-session ${s.id === currentId ? 'active' : ''}`}
              onClick={() => handleSelect(s.id)}
            >
              <div className="ss-info">
                {editingSessionId === s.id ? (
                  <input
                    type="text"
                    className="ss-rename-input"
                    value={editTitleText}
                    onChange={e => setEditTitleText(e.target.value)}
                    onKeyDown={e => handleRenameKeyDown(e, s.id)}
                    onBlur={() => handleRenameSubmit(s.id)}
                    autoFocus
                    onClick={e => e.stopPropagation()}
                  />
                ) : (
                  <div className="ss-title" onDoubleClick={(e) => handleStartRename(e, s)}>{s.title}</div>
                )}
              </div>
              {editingSessionId !== s.id && (
                <div className="ss-actions">
                  <button className="ss-rename" onClick={e => handleStartRename(e, s)} aria-label={`Rename: ${s.title}`}>
                    <IconPencil />
                  </button>
                  <button className="ss-delete" onClick={e => handleDelete(e, s.id)} aria-label={`Delete: ${s.title}`}>
                    <IconTrash />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>

        {/* ── FOOTER: user info + settings ── */}
        <div className="sidebar-footer">
          <div className="sidebar-divider" style={{ margin: '0 0 10px' }} />

          <Link
            to="/settings"
            id="sidebar-settings"
            className={`sidebar-nav-item${location.pathname === '/settings' ? ' active' : ''}`}
            onClick={() => { if (window.innerWidth < 1024) onClose(); }}
            title="Settings"
          >
            <span className="sidebar-nav-icon">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </span>
            <span className="sidebar-nav-label">Settings</span>
          </Link>

          {/* User row at very bottom */}
          <div className="sidebar-user-row">
            <div className="sidebar-user-avatar">
              {user?.picture ? (
                <img src={user.picture} alt={user?.name} width="32" height="32" style={{ borderRadius: '50%', objectFit: 'cover' }} />
              ) : (
                <span>{initials}</span>
              )}
            </div>
            <div className="sidebar-user-info">
              <div className="sidebar-user-name">{user?.name || guest?.name || 'Guest'}</div>
              <div className="sidebar-user-plan">{isAuthenticated ? 'Free' : 'Guest mode'}</div>
            </div>
            {!isAuthenticated && (
              <Link to="/login" className="sidebar-upgrade-btn" title="Sign in to sync tasks and history">
                Sign in
              </Link>
            )}
          </div>
        </div>
      </aside>

      {connectOpen && <ConnectModal onClose={() => setConnectOpen(false)} />}
    </>
  );
};

export default ChatSidebar;
