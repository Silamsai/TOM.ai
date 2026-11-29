import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, CheckCircle2, AlertTriangle, ArrowLeft } from 'lucide-react';
import { completeConnectorCallback } from '../services/api';
import InteractiveLogo from '../components/InteractiveLogo';
import '../styles/pages.css';

const NAMES = { github: 'GitHub', notion: 'Notion', slack: 'Slack' };

/**
 * ConnectorCallback
 * Handles the redirect back from GitHub / Notion / Slack after the user approves access.
 * The connector id is remembered in localStorage before redirecting away.
 */
const ConnectorCallback = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [status, setStatus] = useState('processing');
  const [message, setMessage] = useState('');
  const hasRun = useRef(false);
  const connectorId = localStorage.getItem('tom_connector_pending') || '';
  const name = NAMES[connectorId] || 'App';

  useEffect(() => {
    if (hasRun.current) return;
    hasRun.current = true;

    const code = searchParams.get('code');
    const state = searchParams.get('state');
    const error = searchParams.get('error');

    const fail = (msg) => {
      localStorage.removeItem('tom_connector_pending');
      setStatus('error');
      setMessage(msg);
    };

    if (error) {
      fail(error === 'access_denied' ? `You cancelled the ${name} connection. You can try again anytime.` : `${name} returned an error: ${error}`);
      return;
    }
    if (!connectorId || !NAMES[connectorId]) {
      fail('We could not tell which app you were connecting. Please start again from the Connect menu.');
      return;
    }
    if (!code || !state) {
      fail(`No authorization code received from ${name}. Please try again.`);
      return;
    }

    const key = `connector_code_${code}`;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, 'true');

    completeConnectorCallback(connectorId, code, state)
      .then((res) => {
        localStorage.removeItem('tom_connector_pending');
        localStorage.setItem('tom_connector_success', connectorId);
        setStatus('success');
        setMessage(res.data?.data?.account ? `Connected as ${res.data.data.account}.` : '');
        setTimeout(() => navigate('/chat', { replace: true }), 1000);
      })
      .catch((err) => {
        sessionStorage.removeItem(key);
        fail(err.response?.data?.message || `Something went wrong while connecting ${name}.`);
      });
  }, [searchParams, navigate, connectorId, name]);

  return (
    <div className="auth-page">
      <div className="auth-card" style={{ textAlign: 'center' }}>
        <div className="auth-logo">
          <span className="logo-icon"><InteractiveLogo width={32} height={32} /></span>
          <h1>tom.ai</h1>
        </div>

        {status === 'processing' && (
          <div style={{ padding: '12px 0' }}>
            <div className="google-callback-spinner" />
            <h2 className="auth-title" style={{ marginTop: '20px' }}>Connecting {name}…</h2>
            <p className="auth-subtitle">Saving the access you approved. This only takes a moment.</p>
          </div>
        )}

        {status === 'success' && (
          <div style={{ padding: '12px 0', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <CheckCircle2 size={48} style={{ color: 'var(--success, #22c55e)', marginBottom: '12px' }} />
            <h2 className="auth-title">{name} Connected!</h2>
            <p className="auth-subtitle">{message} You can now ask tom.ai about your {name} data. Redirecting…</p>
          </div>
        )}

        {status === 'error' && (
          <div style={{ padding: '12px 0', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <AlertTriangle size={48} style={{ color: 'var(--error, #ef4444)', marginBottom: '12px' }} />
            <h2 className="auth-title" style={{ color: 'var(--error, #f87171)' }}>Connection Failed</h2>
            <div className="alert alert-error" role="alert" style={{ marginTop: '16px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <AlertCircle size={14} />
              <span>{message}</span>
            </div>
            <button
              className="btn btn-primary btn-full"
              onClick={() => navigate('/chat')}
              style={{ marginTop: '24px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
            >
              <ArrowLeft size={16} />
              <span>Back to chat</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default ConnectorCallback;
