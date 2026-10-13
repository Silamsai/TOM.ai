import React, { useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { AlertCircle } from 'lucide-react';
import { getToken, clearGuestProfile } from '../utils/storage';
import { redirectToGoogle } from '../utils/googleAuth';
import AuthLegalNotice from '../components/AuthLegalNotice';
import '../styles/welcome.css';

const Welcome = () => {
  const navigate = useNavigate();
  const [googleError, setGoogleError] = useState('');

  useEffect(() => {
    clearGuestProfile();
    if (getToken()) {
      navigate('/chat', { replace: true });
    }
  }, [navigate]);

  const handleGoogleLogin = () => {
    setGoogleError('');
    try {
      redirectToGoogle();
    } catch (err) {
      if (err.message === 'GOOGLE_NOT_CONFIGURED') {
        setGoogleError('Google login is not configured yet. Add REACT_APP_GOOGLE_CLIENT_ID to your .env file.');
      } else {
        setGoogleError('Could not connect to Google. Please try again.');
      }
    }
  };

  return (
    <div className="welcome-page">
      <div className="welcome-atmosphere" aria-hidden="true" />

      <motion.div
        className="welcome-hero"
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
      >
        <img
          className="welcome-hero-mark"
          src="/images/logo.png"
          alt=""
          width="48"
          height="48"
        />
        <h1 className="welcome-hero-brand">tom.ai</h1>
        <p className="welcome-hero-tagline">
          Chat, tasks, and personal knowledge — in one calm workspace.
        </p>

        {googleError && (
          <div className="welcome-error" role="alert">
            <AlertCircle size={14} />
            <span>{googleError}</span>
          </div>
        )}

        <div className="welcome-ctas">
          <button
            id="welcome-google-btn"
            type="button"
            className="wc-btn wc-btn--google"
            onClick={handleGoogleLogin}
          >
            <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
              <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
              <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
              <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
              <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
            </svg>
            Continue with Google
          </button>

          <Link id="welcome-signup-btn" to="/signup" className="wc-btn wc-btn--email">
            Continue with Email
          </Link>

          <div className="welcome-cta-row">
            <Link id="welcome-login-link" to="/login" className="wc-btn wc-btn--signin">
              Sign In
            </Link>
            <button
              id="welcome-guest-btn"
              type="button"
              className="wc-btn wc-btn--ghost"
              onClick={() => navigate('/chat')}
            >
              Continue as Guest
            </button>
          </div>
        </div>

        <AuthLegalNotice className="wc-legal" />
      </motion.div>
    </div>
  );
};

export default Welcome;
