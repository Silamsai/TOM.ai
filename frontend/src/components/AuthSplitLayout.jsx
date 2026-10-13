import React from 'react';
import { Link } from 'react-router-dom';
import '../styles/auth-split.css';

/**
 * Split auth shell: form on the left, brand image on the right.
 */
const AuthSplitLayout = ({
  children,
  panelTitle = 'tom.ai',
  panelSubtitle = 'Chat, tasks, and personal knowledge — in one calm workspace.',
  imageSrc = '/images/auth-panel.jpg',
}) => (
  <div className="auth-split">
    <div className="auth-split-left">
      <Link to="/" className="auth-split-brand">
        <img src="/images/logo.png" alt="" width="28" height="28" />
        <span>tom.ai</span>
      </Link>
      <div className="auth-split-form-wrap">
        {children}
      </div>
    </div>

    <aside className="auth-split-right" aria-hidden="true">
      <img
        className="auth-split-image"
        src={imageSrc}
        alt=""
      />
      <div className="auth-split-overlay">
        <p className="auth-split-panel-title">{panelTitle}</p>
        <p className="auth-split-panel-sub">{panelSubtitle}</p>
      </div>
    </aside>
  </div>
);

export default AuthSplitLayout;
