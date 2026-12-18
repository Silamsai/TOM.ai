import React from 'react';
import { openConnect } from '../utils/connections';
import '../styles/connected-apps.css';

/* Phones have room for 3 logos; the rest become "+N" */
const maxShown = () => (window.innerWidth <= 768 ? 3 : Infinity);

/** Logos of the connected apps, shown in the chat bar. Click to manage them. */
const ConnectedApps = ({ apps }) => {
  if (!apps.length) return null;
  const names = apps.map((a) => a.name).join(', ');
  const shown = apps.slice(0, maxShown());
  const hidden = apps.length - shown.length;

  return (
    <button type="button" className="connected-apps" onClick={openConnect} title={`Connected: ${names}`} aria-label={`Connected apps: ${names}. Manage connections`}>
      {shown.map(({ id, Icon, color }) => (
        <span key={id} className="connected-app-logo"><Icon size={13} color={color} aria-hidden="true" /></span>
      ))}
      {hidden > 0 && <span className="connected-apps-more">+{hidden}</span>}
    </button>
  );
};

export default ConnectedApps;
