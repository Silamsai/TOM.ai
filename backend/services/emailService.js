/**
 * emailService.js — sends tom.ai's own emails (codes, password, tasks).
 * Emails the AI writes for a user go through that user's Gmail instead: see gmailService.js.
 *
 * Transport:
 *   1. Gmail SMTP  → GMAIL_USER + GMAIL_APP_PASSWORD (https://myaccount.google.com/apppasswords)
 *   2. SendGrid    → SENDGRID_API_KEY (optional, used only if Gmail isn't set up)
 */
const tls = require('node:tls');
const nodemailer = require('nodemailer');
const axios = require('axios');
const templates = require('./emailTemplates');
const { LOGO_CID, LOGO_PNG_BASE64 } = require('./emailLogo');

const SENDER_NAME = 'tom.ai';
const SMTP_HOST = 'smtp.gmail.com';
const SMTP_PORT = 465;

/**
 * Nodemailer connects to a resolved IP address, which Cloudflare Workers refuses.
 * Opening the TLS connection by host name works, so we hand it a ready socket.
 */
const getSocket = (_options, callback) => {
  const socket = tls.connect({ host: SMTP_HOST, port: SMTP_PORT, servername: SMTP_HOST });
  const onError = (err) => callback(err);
  socket.once('error', onError);
  socket.once('secureConnect', () => {
    socket.removeListener('error', onError);
    callback(null, { connection: socket, secured: true });
  });
};

const sendWithGmail = async ({ user, pass, to, subject, html, text }) => {
  const transport = nodemailer.createTransport({
    host: SMTP_HOST, port: SMTP_PORT, secure: true, getSocket, auth: { user, pass },
  });
  try {
    await transport.sendMail({
      from: { name: SENDER_NAME, address: user },
      to,
      subject,
      html,
      text,
      attachments: [{ filename: 'logo.png', content: LOGO_PNG_BASE64, encoding: 'base64', cid: LOGO_CID, contentType: 'image/png', contentDisposition: 'inline' }],
    });
  } catch (err) {
    if (err.code === 'EAUTH') {
      throw new Error('Gmail rejected the login. Check GMAIL_USER and GMAIL_APP_PASSWORD (an app password, not your normal password).');
    }
    throw err;
  }
};

const sendWithSendGrid = async ({ to, subject, html, text }) => {
  try {
    await axios.post('https://api.sendgrid.com/v3/mail/send', {
      personalizations: [{ to: [{ email: to }] }],
      from: { email: process.env.GMAIL_USER || 'TomAi.alerts@gmail.com', name: SENDER_NAME },
      subject,
      content: [{ type: 'text/plain', value: text }, { type: 'text/html', value: html }],
      attachments: [{ filename: 'logo.png', content: LOGO_PNG_BASE64, type: 'image/png', disposition: 'inline', content_id: LOGO_CID }],
    }, { headers: { Authorization: `Bearer ${process.env.SENDGRID_API_KEY}` } });
  } catch (err) {
    throw new Error(`SendGrid API error: ${err.response?.data ? JSON.stringify(err.response.data) : err.message}`);
  }
};

const sendMail = async (to, message) => {
  const user = (process.env.GMAIL_USER || '').trim();
  const pass = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, ''); // Google shows it with spaces

  let provider;
  if (user && pass) {
    provider = 'Gmail';
    await sendWithGmail({ user, pass, to, ...message });
  } else if (process.env.SENDGRID_API_KEY) {
    provider = 'SendGrid';
    await sendWithSendGrid({ to, ...message });
  } else {
    throw new Error('Email is not set up: add GMAIL_USER and GMAIL_APP_PASSWORD to the backend.');
  }
  console.log(`[EmailService] Sent via ${provider}: ${to}`);
};

module.exports = {
  sendOTPEmail: (email, otp) => sendMail(email, templates.verifyEmail(otp)),
  sendPasswordResetEmail: (email, otp) => sendMail(email, templates.resetPassword(otp)),
  sendConfirmationEmail: (email) => sendMail(email, templates.passwordChanged()),
  sendTaskReminderEmail: (email, task) => sendMail(email, templates.taskReminder(task)),
  sendTaskCreatedEmail: (email, task) => sendMail(email, templates.taskCreated(task)),
};
