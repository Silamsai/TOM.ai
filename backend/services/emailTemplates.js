/**
 * emailTemplates.js — every email tom.ai sends, as { subject, html, text }.
 *
 * Layout uses tables and inline styles because many mail apps ignore <style>.
 * All values are escaped here, so callers pass plain text.
 */
const { OTP_VALIDITY_MINUTES } = require('../config/constants');
const { LOGO_CID } = require('./emailLogo');

const FONT = "font-family:'DM Sans',-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
const MONO = "font-family:'SF Mono',Consolas,Menlo,monospace;";

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const oneLine = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

const appUrl = (path = '') => `${(process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '')}${path}`;

// ---- Building blocks ---------------------------------------------------------
const paragraph = (text) =>
  `<p style="margin:0 0 20px;${FONT}font-size:15px;line-height:24px;color:#3f3f46;">${escapeHtml(text)}</p>`;

const note = (text) =>
  `<p style="margin:0;${FONT}font-size:13px;line-height:20px;color:#71717a;">${escapeHtml(text)}</p>`;

const codeBox = (code) => `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;">
  <tr><td align="center" style="padding:22px 12px;background:#f4f4f5;border-radius:12px;">
    <div style="${MONO}font-size:34px;line-height:40px;font-weight:700;letter-spacing:8px;padding-left:8px;color:#09090b;">${escapeHtml(code)}</div>
    <div style="${FONT}margin-top:8px;font-size:13px;line-height:18px;color:#71717a;">Expires in ${OTP_VALIDITY_MINUTES} minutes</div>
  </td></tr>
</table>`;

const button = (label, url) => `
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 20px;">
  <tr><td style="background:#09090b;border-radius:10px;">
    <a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 22px;${FONT}font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;">${escapeHtml(label)}</a>
  </td></tr>
</table>`;

const taskBox = (task, details = []) => `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;">
  <tr><td style="padding:18px 20px;background:#f4f4f5;border-radius:12px;">
    <div style="${FONT}font-size:17px;line-height:24px;font-weight:700;color:#09090b;word-break:break-word;">${escapeHtml(task.taskName)}</div>
    ${task.description ? `<div style="${FONT}margin-top:4px;font-size:14px;line-height:21px;color:#52525b;word-break:break-word;">${escapeHtml(task.description)}</div>` : ''}
    ${details.map(([label, value]) => `<div style="${FONT}margin-top:8px;font-size:13px;line-height:18px;color:#71717a;">${escapeHtml(label)}: <strong style="color:#27272a;">${escapeHtml(value)}</strong></div>`).join('')}
  </td></tr>
</table>`;

/** Shared page: logo, white card, footer. `preview` is the grey text shown in the inbox list. */
const layout = ({ preview, title, body, footer }) => `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background:#f4f4f5;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preview)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;">
    <tr><td align="center" style="padding:32px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;">
        <tr><td style="padding:0 4px 18px;">
          <table role="presentation" cellpadding="0" cellspacing="0"><tr>
            <td><img src="cid:${LOGO_CID}" width="40" height="40" alt="" style="display:block;border:0;border-radius:10px;"></td>
            <td style="padding-left:10px;${FONT}font-size:20px;font-weight:700;color:#09090b;">tom.ai</td>
          </tr></table>
        </td></tr>
        <tr><td style="padding:32px 28px;background:#ffffff;border:1px solid #e4e4e7;border-radius:16px;">
          <h1 style="margin:0 0 12px;${FONT}font-size:22px;line-height:30px;font-weight:700;color:#09090b;">${escapeHtml(title)}</h1>
          ${body}
        </td></tr>
        <tr><td style="padding:18px 4px 0;${FONT}font-size:12px;line-height:18px;color:#71717a;">${escapeHtml(footer)}</td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

const ACCOUNT_FOOTER = 'Sent by tom.ai about your account. Please don\'t reply to this email.';
const TASK_FOOTER = 'Sent by tom.ai because you have tasks in your account. Please don\'t reply to this email.';

// ---- Emails --------------------------------------------------------------------
const codeEmail = ({ subject, title, intro, ignore, otp }) => ({
  subject,
  html: layout({ preview: intro, title, footer: ACCOUNT_FOOTER, body: paragraph(intro) + codeBox(otp) + note(ignore) }),
  text: `${title}\n\n${intro}\n\n${otp}\n\nExpires in ${OTP_VALIDITY_MINUTES} minutes.\n\n${ignore}\n\ntom.ai`,
});

const verifyEmail = (otp) => codeEmail({
  subject: 'Your tom.ai verification code',
  title: 'Verify your email',
  intro: 'Enter this code in tom.ai to finish creating your account.',
  ignore: 'Never share this code with anyone. If you didn\'t sign up for tom.ai, you can ignore this email.',
  otp,
});

const resetPassword = (otp) => codeEmail({
  subject: 'Reset your tom.ai password',
  title: 'Reset your password',
  intro: 'Enter this code in tom.ai to choose a new password.',
  ignore: 'Never share this code with anyone. If you didn\'t ask for this, ignore this email and your password will stay the same.',
  otp,
});

const passwordChanged = () => {
  const intro = 'Your tom.ai password was changed. You can now sign in with your new password.';
  const warning = 'If this wasn\'t you, reset your password right away using "Forgot password" on the sign-in page.';
  const url = appUrl('/login');
  return {
    subject: 'Your tom.ai password was changed',
    html: layout({ preview: intro, title: 'Password changed', footer: ACCOUNT_FOOTER, body: paragraph(intro) + button('Sign in', url) + note(warning) }),
    text: `Password changed\n\n${intro}\n\nSign in: ${url}\n\n${warning}\n\ntom.ai`,
  };
};

const taskEmail = ({ subject, title, intro, task, details = [] }) => {
  const url = appUrl('/todos');
  return {
    subject: oneLine(subject).slice(0, 150),
    html: layout({ preview: oneLine(task.taskName), title, footer: TASK_FOOTER, body: paragraph(intro) + taskBox(task, details) + button('Open my tasks', url) }),
    text: [title, '', intro, '', task.taskName, task.description, ...details.map(([l, v]) => `${l}: ${v}`), '', `Open my tasks: ${url}`, '', 'tom.ai']
      .filter((line) => line !== undefined && line !== null).join('\n'),
  };
};

const taskReminder = (task) => taskEmail({
  subject: `Reminder: ${task.taskName}`,
  title: 'It\'s time for your task',
  intro: 'You asked tom.ai to remind you about this.',
  task,
});

const taskCreated = (task) => {
  const details = [];
  if (task.dueDate) {
    details.push(['Due', new Date(task.dueDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })]);
  }
  if (task.reminderTime) details.push(['Reminder', task.reminderTime]);
  if (task.priority) details.push(['Priority', task.priority[0].toUpperCase() + task.priority.slice(1)]);
  return taskEmail({
    subject: `Task created: ${task.taskName}`,
    title: 'Task created',
    intro: 'This was added to your task list.',
    task,
    details,
  });
};

module.exports = { verifyEmail, resetPassword, passwordChanged, taskReminder, taskCreated };
