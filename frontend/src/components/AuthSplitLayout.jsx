import React from 'react';
import { Link } from 'react-router-dom';
import '../styles/auth-split.css';
import CatLogo from './CatLogo';

/**
 * Split auth shell: form on the left, big brand cat on the right
 * (its eyes follow the cursor around the page).
 */
const AuthSplitLayout = ({
  children,
  panelTitle = 'tom.ai',
  panelSubtitle = 'Chat, tasks, and personal knowledge — in one calm workspace.',
}) => (
  <div className="auth-split">
    <div className="auth-split-left">
      <Link to="/" className="auth-split-brand">
        <CatLogo size={28} />
        <span>tom.ai</span>
      </Link>
      <div className="auth-split-form-wrap">
        {children}
      </div>
    </div>

    <aside className="auth-split-right" aria-hidden="true">
      <div className="auth-split-hero">
        <CatLogo className="auth-split-cat" size={260} />
        <p className="auth-split-panel-title">{panelTitle}</p>
        <p className="auth-split-panel-sub">{panelSubtitle}</p>
      </div>
    </aside>
  </div>
);

export default AuthSplitLayout;
