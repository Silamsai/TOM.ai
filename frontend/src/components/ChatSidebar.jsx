import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Search, SquarePen, Image as ImageIcon, ListChecks, LayoutGrid, PanelLeftOpen, PanelLeftClose, Settings, LogOut, LogIn,
} from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { getAllSessions, createSession, deleteSession, setCurrentId, getCurrentId, renameSession, onSessionsChanged } from '../utils/chatSessions';
import {
  getGoogleConnectUrl, getUserIntegrations,
  revokeGmailAccess, revokeCalendarAccess, revokeTasksAccess, revokeDriveAccess, revokeAllGoogle,
  getConnectorStatus, getConnectorConnectUrl, disconnectConnector, deleteChatConversation, renameChatConversation
} from '../services/api';
import { getUser, getGuestProfile, getToken, clearAll } from '../utils/storage';
import {
  IconTrash, IconClose, IconPencil,
  IconConnect, IconPlug, IconLock, IconCheck, IconLoader,
} from './icons/UiIcons';
import { SiGmail, SiGooglecalendar, SiGoogletasks, SiGoogledrive, SiNotion, SiGithub } from 'react-icons/si';
import { FaSlack } from 'react-icons/fa';
import { FcGoogle } from 'react-icons/fc';
import '../styles/sidebar.css';
import CatLogo from './CatLogo';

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
            <CatLogo size={22} />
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

/* ── Main Sidebar ──
 * Desktop: open = full sidebar, closed = slim icon rail.
 * Mobile (<1024px): open = slide-over drawer, closed = hidden (header hamburger opens it).
 */
const ChatSidebar = ({ isOpen, onClose, onOpen, onSessionChange, onNewChat, isAuthenticated }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const [, forceUpdate] = useState(0);
  const [connectOpen, setConnectOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [editingSessionId, setEditingSessionId] = useState(null);
  const [editTitleText, setEditTitleText] = useState('');
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef(null);
  const railMenuRef = useRef(null);

  const user = getUser();
  const guest = getGuestProfile();
  const displayName = user?.name || guest?.name || 'Guest';
  const subLine = isAuthenticated ? (user?.email || '') : 'Guest mode';

  const initials = (displayName.split(' ').map(w => w[0]).join('').toUpperCase().substring(0, 2));

  const isMobile = () => window.innerWidth < 1024;

  useEffect(() => {
    if (!userMenuOpen) return undefined;
    const onOutside = (e) => {
      const inSidebar = userMenuRef.current && userMenuRef.current.contains(e.target);
      const inRail = railMenuRef.current && railMenuRef.current.contains(e.target);
      if (!inSidebar && !inRail) setUserMenuOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [userMenuOpen]);

  const refresh = () => forceUpdate(n => n + 1);

  // Re-render when chats are created, titled or renamed anywhere in the app.
  // Deferred so an update that happens during another component's render is safe.
  useEffect(() => onSessionsChanged(() => setTimeout(() => forceUpdate(n => n + 1), 0)), []);

  const currentId = getCurrentId();
  // Like ChatGPT/Claude: an empty, untitled chat only appears once it has a message (or is open)
  const sessions = getAllSessions().filter(s =>
    s.id === currentId || (s.title && s.title !== 'New Chat') || (s.messages && s.messages.length > 0));

  const filteredSessions = searchQuery.trim()
    ? sessions.filter(s => s.title?.toLowerCase().includes(searchQuery.toLowerCase()))
    : sessions;

  const goTo = (path) => {
    navigate(path);
    if (isMobile()) onClose();
  };

  const handleNew = () => {
    if (location.pathname !== '/chat') navigate('/chat');
    const s = createSession(); refresh(); onNewChat && onNewChat(s);
    if (isMobile()) onClose();
  };

  const handleOpenSearch = () => {
    setShowSearch(true);
    if (!isOpen) onOpen && onOpen();
  };

  const handleSelect = (id) => {
    if (location.pathname !== '/chat') navigate('/chat');
    setCurrentId(id); refresh(); onSessionChange && onSessionChange(id);
    if (isMobile()) onClose();
  };

  const handleDelete = (e, id) => {
    e.stopPropagation();
    deleteSession(id);
    refresh();
    if (isAuthenticated) deleteChatConversation(id).catch(() => { });
    if (id === currentId) {
      const rest = getAllSessions();
      if (rest.length > 0) { setCurrentId(rest[0].id); onSessionChange && onSessionChange(rest[0].id); }
      else { const s = createSession(); onNewChat && onNewChat(s); }
    }
  };

  const handleStartRename = (e, session) => {
    e.stopPropagation();
    setEditingSessionId(session.id);
    setEditTitleText(session.title);
  };

  const handleRenameSubmit = (id) => {
    const title = editTitleText.trim();
    if (title) {
      renameSession(id, title); refresh();
      if (isAuthenticated) renameChatConversation(id, title).catch(() => { });
    }
    setEditingSessionId(null);
  };

  const handleRenameKeyDown = (e, id) => {
    if (e.key === 'Enter') handleRenameSubmit(id);
    else if (e.key === 'Escape') setEditingSessionId(null);
  };

  const handleLogout = () => {
    setUserMenuOpen(false);
    clearAll();
    navigate('/login');
  };

  const NAV_ITEMS = [
    { key: 'images', label: 'Images', Icon: ImageIcon, onClick: () => goTo('/image-gen'), active: location.pathname === '/image-gen' },
    { key: 'tasks', label: 'Tasks', Icon: ListChecks, onClick: () => goTo('/todos'), active: location.pathname === '/todos' },
    { key: 'apps', label: 'Apps', Icon: LayoutGrid, onClick: () => setConnectOpen(true), active: false },
  ];

  const Avatar = ({ size = 30 }) => (
    <span className="sb-avatar" style={{ width: size, height: size }}>
      {user?.picture
        ? <img src={user.picture} alt={displayName} referrerPolicy="no-referrer" />
        : <span>{initials}</span>}
    </span>
  );

  const UserMenu = ({ className = '' }) => (
    <div className={`sb-user-menu ${className}`} role="menu">
      <div className="sb-user-menu-head">
        <div className="sb-user-menu-name">{displayName}</div>
        {subLine && <div className="sb-user-menu-sub">{subLine}</div>}
      </div>
      <button type="button" className="sb-user-menu-item" role="menuitem" onClick={() => { setUserMenuOpen(false); goTo('/settings'); }}>
        <Settings size={15} /> Settings
      </button>
      {isAuthenticated ? (
        <button type="button" className="sb-user-menu-item sb-user-menu-danger" role="menuitem" onClick={handleLogout}>
          <LogOut size={15} /> Log out
        </button>
      ) : (
        <button type="button" className="sb-user-menu-item" role="menuitem" onClick={() => { setUserMenuOpen(false); navigate('/login'); }}>
          <LogIn size={15} /> Sign in
        </button>
      )}
    </div>
  );

  return (
    <>
      {/* ═══ Collapsed icon rail (desktop only) ═══ */}
      {!isOpen && (
        <nav className="sidebar-rail" aria-label="Main navigation">
          <button type="button" className="rail-btn rail-logo" onClick={onOpen} title="Open sidebar" aria-label="Open sidebar">
            <CatLogo size={24} className="rail-logo-img" />
            <PanelLeftOpen size={18} className="rail-logo-expand" />
          </button>
          <button type="button" className="rail-btn" onClick={handleNew} title="New chat" aria-label="New chat">
            <SquarePen size={18} />
          </button>
          <button type="button" className="rail-btn" onClick={handleOpenSearch} title="Search chats" aria-label="Search chats">
            <Search size={18} />
          </button>
          {NAV_ITEMS.map(({ key, label, Icon, onClick, active }) => (
            <button key={key} type="button" className={`rail-btn${active ? ' active' : ''}`} onClick={onClick} title={label} aria-label={label}>
              <Icon size={18} />
            </button>
          ))}

          <div className="rail-spacer" />

          <div className="rail-user" ref={railMenuRef}>
            <button type="button" className="rail-btn rail-avatar-btn" onClick={() => setUserMenuOpen(v => !v)} title={displayName} aria-label="Account menu">
              <Avatar size={30} />
            </button>
            {userMenuOpen && <UserMenu className="sb-user-menu--rail" />}
          </div>
        </nav>
      )}

      {isOpen && isMobile() && (
        <div className="sidebar-backdrop" onClick={onClose} aria-hidden="true" />
      )}

      {/* ═══ Full sidebar ═══ */}
      <aside className={`chat-sidebar ${isOpen ? 'open' : ''}`} aria-label="Chat navigation" aria-hidden={!isOpen}>
        <div className="sidebar-top-bar">
          <Link to="/chat" className="sidebar-brand" onClick={() => { if (isMobile()) onClose(); }}>
            <CatLogo size={22} />
            <span>tom.ai</span>
          </Link>
          <div className="sidebar-top-actions">
            <button className="sidebar-icon-btn" onClick={() => setShowSearch(v => !v)} title="Search chats" aria-label="Search chats">
              <Search size={17} />
            </button>
            <button className="sidebar-icon-btn" onClick={onClose} title="Close sidebar" aria-label="Close sidebar">
              <PanelLeftClose size={17} />
            </button>
          </div>
        </div>

        <nav className="sidebar-nav-list">
          <button id="sidebar-new-chat" className="sidebar-nav-item" onClick={handleNew}>
            <span className="sidebar-nav-icon"><SquarePen size={17} /></span>
            <span className="sidebar-nav-label">New chat</span>
          </button>
          {NAV_ITEMS.map(({ key, label, Icon, onClick, active }) => (
            <button key={key} type="button" className={`sidebar-nav-item${active ? ' active' : ''}`} onClick={onClick}>
              <span className="sidebar-nav-icon"><Icon size={17} /></span>
              <span className="sidebar-nav-label">{label}</span>
            </button>
          ))}
        </nav>

        {showSearch && (
          <div className="sidebar-search-box">
            <Search size={13} />
            <input
              type="text"
              placeholder="Search your chats..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              autoFocus
              className="sidebar-search-input"
            />
            {(searchQuery || showSearch) && (
              <button onClick={() => { setSearchQuery(''); setShowSearch(false); }} className="sidebar-search-clear" aria-label="Close search">
                <IconClose />
              </button>
            )}
          </div>
        )}

        <div className="sidebar-section-label">Chats</div>
        <div className="sidebar-sessions" role="list">
          {filteredSessions.length === 0 ? (
            <p className="sidebar-empty">
              {searchQuery ? 'No chats found.' : 'No chats yet.\nStart a conversation!'}
            </p>
          ) : filteredSessions.map(s => (
            <div
              key={s.id}
              role="listitem"
              className={`sidebar-session ${s.id === currentId && location.pathname === '/chat' ? 'active' : ''}`}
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

        {/* ── Footer: account ── */}
        <div className="sidebar-footer" ref={userMenuRef}>
          {userMenuOpen && isOpen && <UserMenu className="sb-user-menu--sidebar" />}
          <button type="button" className="sidebar-user-row" onClick={() => setUserMenuOpen(v => !v)} aria-label="Account menu">
            <Avatar size={32} />
            <span className="sidebar-user-info">
              <span className="sidebar-user-name">{displayName}</span>
              {subLine && <span className="sidebar-user-plan">{subLine}</span>}
            </span>
          </button>
        </div>
      </aside>

      {connectOpen && <ConnectModal onClose={() => setConnectOpen(false)} />}
    </>
  );
};

export default ChatSidebar;
