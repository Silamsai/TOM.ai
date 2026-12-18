import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Terminal,
  CheckSquare,
  Share2,
  Sun,
  Moon,
  User as UserIcon,
  LogOut,
  Menu,
} from 'lucide-react';
import { IconBolt } from '../icons/UiIcons';
import ChatSidebar, { ConnectModal } from '../ChatSidebar';
import { getToken, getUser, getGuestProfile, getTheme, setTheme as saveTheme, clearAll } from '../../utils/storage';
import { onOpenConnect } from '../../utils/connections';
import CatLogo from '../CatLogo';

const TABS = [
  { to: '/chat', id: 'nav-chat-tab', label: 'Chat', Icon: Terminal },
  { to: '/todos', id: 'nav-tasks-tab', label: 'Tasks', Icon: CheckSquare },
  { to: '/settings', id: 'nav-settings-tab', label: 'Settings', Icon: IconBolt },
];

/**
 * Shared app chrome: optional ChatSidebar + top nav (tabs, connect, theme, profile).
 */
const AppShell = ({
  children,
  showSidebar = true,
  onSessionChange,
  onNewChat,
  leftExtra = null,
  rightExtra = null,
  showConnect = true,
  activeTab,
}) => {
  const navigate = useNavigate();
  const location = useLocation();
  const token = getToken();
  const user = getUser();
  const guest = getGuestProfile();
  const [theme, setTheme] = useState(getTheme);
  const [connectOpen, setConnectOpen] = useState(false);
  // Sidebar: full when open, icon rail when closed (desktop). Remembered across pages.
  const [sidebarOpen, setSidebarOpen] = useState(
    () => window.innerWidth >= 1024 && localStorage.getItem('tom_sidebar_open') === 'true'
  );
  const onSidebarOpenChange = (open) => {
    setSidebarOpen(open);
    if (window.innerWidth >= 1024) localStorage.setItem('tom_sidebar_open', open ? 'true' : 'false');
  };
  const [showProfileDropdown, setShowProfileDropdown] = useState(false);
  const profileDropdownRef = useRef(null);

  const displayName = (user?.name || guest?.name || 'Guest').split(' ')[0];
  const initials = (user?.name || guest?.name || 'G')
    .split(' ')
    .map((w) => w[0])
    .join('')
    .toUpperCase()
    .substring(0, 2);

  const currentTab = activeTab || (
    location.pathname.startsWith('/todos') ? '/todos'
      : location.pathname.startsWith('/settings') ? '/settings'
        : location.pathname.startsWith('/image-gen') ? '/image-gen'
          : '/chat'
  );

  useEffect(() => {
    if (theme === 'light') document.body.classList.add('light-mode');
    else document.body.classList.remove('light-mode');
    saveTheme(theme);
  }, [theme]);

  // Lets the chat bar open the Connect window
  useEffect(() => onOpenConnect(() => setConnectOpen(true)), []);

  useEffect(() => {
    const onOutside = (event) => {
      if (profileDropdownRef.current && !profileDropdownRef.current.contains(event.target)) {
        setShowProfileDropdown(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const handleLogout = () => {
    clearAll();
    navigate('/login');
  };

  return (
    <div className="chat-page-v2">
      {showSidebar && (
        <ChatSidebar
          isOpen={sidebarOpen}
          onClose={() => onSidebarOpenChange(false)}
          onOpen={() => onSidebarOpenChange(true)}
          onSessionChange={onSessionChange}
          onNewChat={onNewChat}
          isAuthenticated={!!token}
        />
      )}

      <div className="chat-main-v2">
        <header className={`chat-nav-v2${showSidebar ? ' chat-nav-v2--with-sidebar' : ''}`}>
          <div className="chat-nav-left">
            {showSidebar && (
              <button
                className="chat-nav-hamburger chat-nav-mobile-only"
                onClick={() => onSidebarOpenChange(!sidebarOpen)}
                aria-label="Toggle sidebar"
                title="Chat history"
                type="button"
              >
                <Menu size={18} />
              </button>
            )}
            <Link to="/chat" className={`chat-nav-logo${showSidebar ? ' chat-nav-mobile-only' : ''}`} style={{ textDecoration: 'none' }}>
              <CatLogo size={26} />
              <span>tom.ai</span>
            </Link>
            {leftExtra}
          </div>

          {!showSidebar && (
          <nav className="chat-nav-center">
            {TABS.map(({ to, id, label, Icon }) => (
              <Link
                key={to}
                to={to}
                id={id}
                className={`chat-nav-tab${currentTab === to ? ' chat-nav-tab--active' : ''}`}
              >
                <Icon size={13} />
                <span>{label}</span>
              </Link>
            ))}
          </nav>
          )}

          <div className="chat-nav-right">
            {rightExtra}

            {showConnect && (
              <button
                id="chat-connect-btn"
                type="button"
                className="chat-topbar-connect-btn"
                title="Connect integrations"
                onClick={() => setConnectOpen(true)}
              >
                <Share2 size={13} />
                <span>Connect</span>
              </button>
            )}

            <button
              type="button"
              className="chat-nav-icon-btn"
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} Mode`}
            >
              {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
            </button>

            <div className={`chat-profile-wrapper${showSidebar ? ' chat-nav-mobile-only' : ''}`} ref={profileDropdownRef}>
              <div
                className="chat-user-avatar"
                title={user?.name || guest?.name || 'Guest'}
                onClick={() => setShowProfileDropdown((v) => !v)}
                style={{ cursor: 'pointer' }}
              >
                {user?.picture ? (
                  <img src={user.picture} alt={user.name} width="32" height="32" style={{ borderRadius: '50%', objectFit: 'cover' }} />
                ) : (
                  <span>{initials}</span>
                )}
              </div>

              {displayName && (
                <span
                  className="chat-nav-username"
                  onClick={() => setShowProfileDropdown((v) => !v)}
                  style={{ cursor: 'pointer' }}
                >
                  {displayName}
                </span>
              )}

              {showProfileDropdown && (
                <div className="chat-profile-dropdown">
                  <div className="chat-profile-dropdown-header">
                    <div className="chat-profile-dropdown-name">{user?.name || guest?.name || 'Guest'}</div>
                    <div className="chat-profile-dropdown-email">{user?.email || (token ? '' : 'Guest session')}</div>
                  </div>
                  <div className="chat-profile-dropdown-divider" />
                  <button
                    type="button"
                    className="chat-profile-dropdown-item"
                    onClick={() => { setShowProfileDropdown(false); navigate('/settings'); }}
                  >
                    <UserIcon size={14} />
                    Account Settings
                  </button>
                  {token ? (
                    <button
                      type="button"
                      className="chat-profile-dropdown-item chat-profile-dropdown-logout"
                      onClick={handleLogout}
                    >
                      <LogOut size={14} />
                      Logout
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="chat-profile-dropdown-item"
                      onClick={() => { setShowProfileDropdown(false); navigate('/login'); }}
                    >
                      <UserIcon size={14} />
                      Sign in
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </header>

        {children}
      </div>

      {showConnect && connectOpen && (
        <ConnectModal onClose={() => setConnectOpen(false)} />
      )}
    </div>
  );
};

export default AppShell;
