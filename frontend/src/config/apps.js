import { SiGmail, SiGooglecalendar, SiGoogletasks, SiGoogledrive, SiNotion, SiGithub } from 'react-icons/si';
import { FaSlack } from 'react-icons/fa';

/* ── Google Services (one Google OAuth grants all of these) ── */
export const GOOGLE_APPS = [
  { id: 'gmail', name: 'Gmail', desc: 'Read your emails, write and reply (you click Send)', service: 'gmail', Icon: SiGmail, color: '#EA4335' },
  { id: 'calendar', name: 'Google Calendar', desc: 'Read & create calendar events', service: 'calendar', Icon: SiGooglecalendar, color: '#4285F4' },
  { id: 'tasks', name: 'Google Tasks', desc: 'Manage your task lists', service: 'tasks', Icon: SiGoogletasks, color: '#2684FC' },
  { id: 'drive', name: 'Google Drive', desc: 'Search & read your Docs, Sheets and files', service: 'drive', Icon: SiGoogledrive, color: '#1FA463' },
];

/* ── Third-party connectors (each has its own OAuth consent) ── */
export const THIRD_PARTY_APPS = [
  { id: 'github', name: 'GitHub', desc: 'Read repos, issues & code, propose changes (you approve)', Icon: SiGithub, color: '#181717' },
  { id: 'notion', name: 'Notion', desc: 'Search & read the pages you share', Icon: SiNotion, color: '#000000' },
  { id: 'slack', name: 'Slack', desc: 'Search & read channel messages', Icon: FaSlack, color: '#4A154B' },
];

export const ALL_APPS = [...GOOGLE_APPS, ...THIRD_PARTY_APPS];
