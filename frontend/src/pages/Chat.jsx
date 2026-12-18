import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { sendChatMessage, getChatHistory, getChatConversations, uploadRagDocument, getRagDocuments, deleteRagDocument } from '../services/api';
import ChatMessage from '../components/ChatMessage';
import ConnectedApps from '../components/ConnectedApps';
import VoiceBar from '../components/VoiceBar';
import { getModelLogo } from '../components/icons/ModelLogo';
import { useConnectedApps, openConnect } from '../utils/connections';
import { useVoice } from '../hooks/useVoice';
import { matchVoiceCommand } from '../utils/voiceCommands';
import AppShell from '../components/layout/AppShell';
import AnimatedLogo from '../components/three/AnimatedLogo';
import { getToken, getUser, getGuestProfile } from '../utils/storage';
import { generateGuestResponse } from '../utils/guestAI';
import {
  getOrCreateCurrentSession, getSession,
  addMessage, updateSessionTitle, setCurrentId, createSession,
  setSessionTitle, mergeServerSessions, quickTitle
} from '../utils/chatSessions';
import {
  Send,
  Paperclip,
  BookOpen,
  Sparkles,
  Brain,
  FileText,
  Terminal,
  PenTool,
  Check,
  AlertTriangle,
  Mic,
  MicOff,
  AudioLines,
  Loader2,
  ChevronDown,
  Upload,
  ImagePlus,
  Zap,
  Bot,
  Cpu,
  PenLine,
  Leaf,
  Gem,
  Plus,
  Lightbulb,
  ListChecks,
  Mail,
  ChevronRight,
  ChevronLeft,
} from 'lucide-react';
import '../styles/pages.css';
import '../styles/sidebar.css';

/* Fallback model if backend returns nothing */
const DEFAULT_MODELS = [
  { id: 'openai/gpt-oss-120b', name: 'GPT-OSS 120B (Groq)', shortName: 'OSS 120B', desc: 'Smart, fast reasoning & tool use', color: '#f55036', icon: 'brain' },
];

const ICON_ALIASES = {
  '⚡': 'zap',
  '✨': 'sparkles',
  '🧠': 'brain',
  '🤖': 'bot',
  '🔹': 'gem',
  '✍️': 'pen',
  '🎍': 'leaf',
  '🔌': 'plug',
};

const getModelIcon = (iconName, size = 13) => {
  const key = ICON_ALIASES[iconName] || String(iconName || '').toLowerCase().trim();
  const style = { display: 'inline-block', verticalAlign: 'middle', flexShrink: 0 };

  switch (key) {
    case 'zap':
      return <Zap size={size} style={{ ...style, color: '#fbbf24' }} />;
    case 'sparkles':
      return <Sparkles size={size} style={{ ...style, color: 'var(--grey-200)' }} />;
    case 'brain':
      return <Brain size={size} style={{ ...style, color: '#a78bfa' }} />;
    case 'bot':
      return <Bot size={size} style={{ ...style, color: '#10b981' }} />;
    case 'gem':
    case 'diamond':
      return <Gem size={size} style={{ ...style, color: '#38bdf8' }} />;
    case 'pen':
    case 'penline':
      return <PenLine size={size} style={{ ...style, color: '#f59e0b' }} />;
    case 'leaf':
      return <Leaf size={size} style={{ ...style, color: '#34d399' }} />;
    case 'terminal':
      return <Terminal size={size} style={{ ...style, color: '#38bdf8' }} />;
    default:
      return <Cpu size={size} style={{ ...style, color: '#a0a0a0' }} />;
  }
};

/* Quick starters on the empty chat screen */
const STARTERS = [
  { icon: Mail, label: 'Write an email for me', prompt: 'Help me write a short, polite email. Ask me who it is for and what it is about.' },
  { icon: Lightbulb, label: 'Explain something simply', prompt: 'Explain how AI chatbots work in simple words, like I am new to it.' },
  { icon: ListChecks, label: 'Plan my day', prompt: 'Help me plan my day. Ask me what I need to get done, then make a simple schedule.' },
];

const renderModelProviderIcon = (m, size = 13) => {
  // An image set by the admin, then the maker's logo, then a generic icon
  const raw = (m.icon || m.providerIcon || '').toString().trim();

  if (raw.startsWith('<svg')) {
    return (
      <span
        style={{ width: size, height: size, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', verticalAlign: 'middle' }}
        dangerouslySetInnerHTML={{ __html: raw }}
      />
    );
  }
  if (raw.startsWith('data:') || raw.startsWith('http') || raw.startsWith('/')) {
    return (
      <img
        src={raw}
        alt=""
        style={{ width: size, height: size, objectFit: 'contain', verticalAlign: 'middle' }}
      />
    );
  }

  return getModelLogo(m.id, size) || getModelIcon(raw || 'cpu', size);
};

const API_BASE_URL = process.env.REACT_APP_API_URL || 'http://localhost:5000/api';
const ADMIN_API = `${API_BASE_URL}/admin`;

/* ── File type icon/class helper ── */
const getDocIcon = (fileName = '') => {
  const ext = fileName.split('.').pop()?.toLowerCase();
  if (ext === 'pdf') return { cls: 'pdf', type: 'pdf' };
  if (ext === 'md' || ext === 'markdown') return { cls: 'md', type: 'md' };
  if (ext === 'txt') return { cls: 'txt', type: 'txt' };
  return { cls: 'file', type: 'file' };
};

const formatBytes = (bytes) => {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

/* ══════════════════════════════════════════════════════════════
   Knowledge Base Panel
══════════════════════════════════════════════════════════════ */
const KnowledgeBasePanel = ({ onClose, onUploadSuccess }) => {
  const [docs, setDocs] = useState([]);
  const [loadingDocs, setLoadingDocs] = useState(true);
  const [uploadStatus, setUploadStatus] = useState(null); // null | { type: 'uploading'|'success'|'error', msg: string }
  const [dragOver, setDragOver] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const fileInputRef = useRef(null);

  const fetchDocs = useCallback(async () => {
    try {
      const res = await getRagDocuments();
      setDocs(res.data.data || []);
    } catch {
      setDocs([]);
    } finally {
      setLoadingDocs(false);
    }
  }, []);

  useEffect(() => { fetchDocs(); }, [fetchDocs]);

  const handleUploads = async (files) => {
    if (!files || files.length === 0) return;
    if (files.length > 10) {
      setUploadStatus({ type: 'error', msg: 'You can upload a maximum of 10 files at a time.' });
      setTimeout(() => setUploadStatus(null), 4000);
      return;
    }

    const allowed = ['application/pdf', 'text/plain', 'text/markdown'];
    const validFiles = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const isText = /\.(txt|md|markdown)$/i.test(file.name);
      if (!allowed.includes(file.type) && !isText) {
        setUploadStatus({ type: 'error', msg: `Unsupported format for "${file.name}". Only PDF, TXT, or MD are allowed.` });
        setTimeout(() => setUploadStatus(null), 4000);
        return;
      }
      if (file.size > 100 * 1024 * 1024) {
        setUploadStatus({ type: 'error', msg: `"${file.name}" is too large. Max size is 100 MB.` });
        setTimeout(() => setUploadStatus(null), 4000);
        return;
      }
      validFiles.push(file);
    }

    for (let i = 0; i < validFiles.length; i++) {
      const file = validFiles[i];
      setUploadStatus({
        type: 'uploading',
        msg: `Indexing ${i + 1} of ${validFiles.length}: "${file.name}"…`
      });
      const formData = new FormData();
      formData.append('file', file);
      try {
        await uploadRagDocument(formData);
        if (onUploadSuccess) {
          onUploadSuccess(file.name);
        }
      } catch (err) {
        const msg = err.response?.data?.message || `Failed to index "${file.name}".`;
        setUploadStatus({ type: 'error', msg });
        await fetchDocs();
        setTimeout(() => setUploadStatus(null), 5000);
        return;
      }
    }

    setUploadStatus({
      type: 'success',
      msg: `Successfully indexed ${validFiles.length} document${validFiles.length > 1 ? 's' : ''}!`
    });
    await fetchDocs();
    setTimeout(() => setUploadStatus(null), 3500);
  };

  const handleDrop = (e) => {
    e.preventDefault(); setDragOver(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) handleUploads(files);
  };

  const handleDelete = async (id, name) => {
    if (!window.confirm(`Delete "${name}" from your knowledge base?`)) return;
    setDeletingId(id);
    try {
      await deleteRagDocument(id);
      setDocs(prev => prev.filter(d => d._id !== id));
    } catch {
      alert('Could not delete document. Please try again.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="kb-panel-overlay" onClick={onClose}>
      <div className="kb-panel" onClick={e => e.stopPropagation()}>

        {/* Header */}
        <div className="kb-panel-header">
          <div className="kb-panel-title">
            <div className="kb-panel-title-icon">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
                <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
              </svg>
            </div>
            <div>
              <h3>Knowledge Base</h3>
              <p>{docs.length} document{docs.length !== 1 ? 's' : ''} indexed</p>
            </div>
          </div>
          <button className="kb-panel-close" onClick={onClose} aria-label="Close">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Drop zone */}
        <div
          className={`kb-dropzone${dragOver ? ' drag-over' : ''}`}
          onDragOver={e => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          onClick={() => uploadStatus?.type !== 'uploading' && fileInputRef.current?.click()}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            accept=".pdf,.txt,.md,.markdown"
            onChange={e => { handleUploads(Array.from(e.target.files)); e.target.value = null; }}
          />
          <div className="kb-dropzone-icon">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
          </div>
          <h4>Drag & drop your document here</h4>
          <p>Or click to browse your files</p>
          <button
            className="kb-upload-btn"
            onClick={e => { e.stopPropagation(); fileInputRef.current?.click(); }}
            disabled={uploadStatus?.type === 'uploading'}
            type="button"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M12 5v14M5 12l7-7 7 7" />
            </svg>
            Choose File
          </button>
          <p className="kb-dropzone-formats">PDF · TXT · MD · Markdown · up to 100 MB</p>
        </div>

        {/* Upload status */}
        {uploadStatus && (
          <div className={`kb-status ${uploadStatus.type}`}>
            {uploadStatus.type === 'uploading' && <div className="kb-status-spinner" />}
            {uploadStatus.type === 'success' && <span>✓</span>}
            {uploadStatus.type === 'error' && <span>⚠</span>}
            <span>{uploadStatus.msg}</span>
          </div>
        )}

        {/* Document list */}
        <div className="kb-docs-section">
          <div className="kb-docs-label">
            Indexed Documents
          </div>
          {loadingDocs ? (
            <div className="kb-empty" style={{ color: 'rgba(255,255,255,0.2)' }}>Loading…</div>
          ) : docs.length === 0 ? (
            <div className="kb-empty">
              <BookOpen size={40} style={{ opacity: 0.25, display: 'block', margin: '0 auto 10px', color: 'currentColor' }} />
              No documents yet. Upload a PDF, TXT, or Markdown file to get started.
            </div>
          ) : docs.map(doc => {
            const { cls, type } = getDocIcon(doc.fileName);
            return (
              <div key={doc._id} className="kb-doc-item">
                <div className={`kb-doc-icon ${cls}`}>
                  {type === 'pdf' ? <FileText size={16} /> : (type === 'md' ? <PenTool size={16} /> : (type === 'txt' ? <FileText size={16} /> : <Paperclip size={16} />))}
                </div>
                <div className="kb-doc-info">
                  <div className="kb-doc-name" title={doc.fileName}>{doc.fileName}</div>
                  <div className="kb-doc-meta">
                    <span>{formatBytes(doc.fileSize)}</span>
                    <span className="kb-doc-chunks">
                      <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></svg>
                      {doc.chunkCount} chunks
                    </span>
                    <span>{new Date(doc.createdAt).toLocaleDateString()}</span>
                  </div>
                </div>
                <button
                  className="kb-doc-delete"
                  onClick={() => handleDelete(doc._id, doc.fileName)}
                  disabled={deletingId === doc._id}
                  title="Remove from knowledge base"
                  type="button"
                >
                  {deletingId === doc._id ? (
                    <div className="kb-status-spinner" style={{ width: 12, height: 12 }} />
                  ) : (
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                      <polyline points="3 6 5 6 21 6" />
                      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                    </svg>
                  )}
                </button>
              </div>
            );
          })}
        </div>

      </div>
    </div>
  );
};

/* ══════════════════════════════════════════════════════════════
   Main Chat Component
══════════════════════════════════════════════════════════════ */
const Chat = () => {
  const navigate = useNavigate();
  const token = getToken();
  const connectedApps = useConnectedApps(!!token);
  // Chat mode: 'standard' | 'personal'
  const [chatMode, setChatMode] = useState(() => localStorage.getItem('tom_chat_mode') || 'standard');
  const [sessionId, setSessionId] = useState(() => getOrCreateCurrentSession().id);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [replyingTo, setReplyingTo] = useState(null);
  const [attachments, setAttachments] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [kbOpen, setKbOpen] = useState(false);

  // Guests dictate with the browser's own speech recognition; signed-in users go through useVoice
  const [isRecording, setIsRecording] = useState(false);
  const recognitionRef = useRef(null);
  const baseInputRef = useRef('');

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        recognitionRef.current.stop();
      }
    };
  }, []);

  const toggleRecording = () => {
    if (isRecording) {
      if (recognitionRef.current) {
        recognitionRef.current.stop();
      }
      setIsRecording(false);
    } else {
      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRecognition) {
        alert("Speech recognition is not supported in this browser. Please try Chrome, Edge, or Safari.");
        return;
      }

      baseInputRef.current = input;

      const rec = new SpeechRecognition();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'en-US';

      rec.onstart = () => {
        setIsRecording(true);
        setError('');
      };

      rec.onresult = (event) => {
        let interimTranscript = '';
        let finalTranscript = '';

        for (let i = 0; i < event.results.length; ++i) {
          const transcriptSegment = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            finalTranscript += transcriptSegment;
          } else {
            interimTranscript += transcriptSegment;
          }
        }

        const base = baseInputRef.current;
        const speechText = (finalTranscript + interimTranscript).trim();
        setInput(base ? `${base} ${speechText}` : speechText);
      };

      rec.onerror = (e) => {
        console.error("Speech recognition error:", e.error);
        setIsRecording(false);
        if (e.error === 'not-allowed') {
          setError("Microphone access was denied. Please enable microphone permissions in your browser settings.");
        } else if (e.error === 'network') {
          setError("This browser blocks its built-in speech recognition (Brave does this). Sign in to use tom.ai's own voice input.");
        } else if (e.error !== 'no-speech') {
          setError(`Speech recognition error: ${e.error}`);
        }
      };

      rec.onend = () => {
        setIsRecording(false);
      };

      recognitionRef.current = rec;
      rec.start();
    }
  };

  /* ── Dynamic model list from admin config ── */
  const [availableModels, setAvailableModels] = useState(DEFAULT_MODELS);

  useEffect(() => {
    fetch(`${ADMIN_API}/ai-models-public`)
      .then(r => r.json())
      .then(d => {
        if (d.success && d.data && d.data.length > 0) {
          // Flatten providers → flat model list with color from provider
          const models = d.data.flatMap(provider =>
            (provider.models || []).map(m => ({
              ...m,
              color: provider.color || '#38bdf8',
              providerName: provider.name,
              providerIcon: provider.icon,
            }))
          );
          if (models.length > 0) setAvailableModels(models);
        }
      })
      .catch(() => { /* keep defaults */ });
  }, []);

  const [selectedModel, setSelectedModel] = useState(() => {
    return localStorage.getItem('tom_ai_model') || 'openai/gpt-oss-120b';
  });
  const [showModelDropdown, setShowModelDropdown] = useState(false);
  const modelDropdownRef = useRef(null);
  // Where the model menu opens: below the button, or above it when there isn't room below
  const [modelMenuPlacement, setModelMenuPlacement] = useState({ up: false, maxHeight: 340 });

  const toggleModelDropdown = () => {
    if (showModelDropdown) { setShowModelDropdown(false); return; }
    const rect = modelDropdownRef.current?.getBoundingClientRect();
    if (rect) {
      const viewportH = window.visualViewport?.height || window.innerHeight;
      const spaceBelow = viewportH - rect.bottom - 16;
      const spaceAbove = rect.top - 16;
      const needed = 300;
      const up = spaceBelow < needed && spaceAbove > spaceBelow;
      const room = up ? spaceAbove : spaceBelow;
      // header (~45px) + gap; keep the list scrollable inside the visible area
      setModelMenuPlacement({ up, maxHeight: Math.max(140, Math.min(340, room - 60)) });
    }
    setShowModelDropdown(true);
  };

  /* ── "+" menu: add files, generate image, knowledge base, model (on phones) ── */
  const [showPlusMenu, setShowPlusMenu] = useState(false);
  const [plusView, setPlusView] = useState('main'); // 'main' | 'models'
  const plusMenuRef = useRef(null);
  const closePlusMenu = () => { setShowPlusMenu(false); setPlusView('main'); };

  useEffect(() => {
    if (!showPlusMenu) return undefined;
    const onOutside = (e) => {
      if (plusMenuRef.current && !plusMenuRef.current.contains(e.target)) { setShowPlusMenu(false); setPlusView('main'); }
    };
    const onEsc = (e) => { if (e.key === 'Escape') { setShowPlusMenu(false); setPlusView('main'); } };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('touchstart', onOutside);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('touchstart', onOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [showPlusMenu]);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (modelDropdownRef.current && !modelDropdownRef.current.contains(event.target)) {
        setShowModelDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  /* If selected model is not in available models, switch to first available */
  useEffect(() => {
    if (availableModels.length > 0 && !availableModels.find(m => m.id === selectedModel)) {
      const fallback = availableModels[0].id;
      setSelectedModel(fallback);
      localStorage.setItem('tom_ai_model', fallback);
    }
  }, [availableModels, selectedModel]);

  const messagesEndRef = useRef(null);
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);

  const onDocumentUploaded = (fileName) => {
    const statusMsg = {
      type: 'bot',
      message: `Document **${fileName}** has been uploaded and indexed. You can ask questions about it in Personal mode.`,
      timestamp: new Date().toISOString(),
      id: `b-upload-${Date.now()}-${Math.random()}`
    };
    setMessages(prev => [...prev, statusMsg]);
    addMessage(sessionId, statusMsg);
  };

  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      setAttachments([{
        inlineData: { data: ev.target.result.split(',')[1], mimeType: file.type },
        fileName: file.name
      }]);
    };
    reader.readAsDataURL(file);
    e.target.value = null;
  };

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  useEffect(() => { scrollToBottom(); }, [messages, scrollToBottom]);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 140)}px`;
    }
  }, [input]);

  /* ── Load chat titles from the server so the sidebar history is named on every device ── */
  useEffect(() => {
    if (!token) return;
    getChatConversations()
      .then(res => mergeServerSessions(res.data?.data || []))
      .catch(() => { /* sidebar keeps local titles */ });
  }, [token]);

  useEffect(() => {
    if (token) {
      const fetchHistory = async () => {
        try {
          const res = await getChatHistory(sessionId);
          const history = res.data.data || [];
          const mapped = history.flatMap(item => [
            { type: 'user', message: item.userMessage, timestamp: item.timestamp, id: `u-${item.messageId}`, attachments: item.attachments },
            { type: 'bot', message: item.claudeResponse, timestamp: item.timestamp, id: `b-${item.messageId}`, emailDrafts: item.emailDrafts, githubChanges: item.githubChanges },
          ]);
          setMessages(mapped);
        } catch { setMessages([]); }
      };
      fetchHistory();
    } else {
      const session = getSession(sessionId);
      setMessages(session?.messages || []);
    }
    setError('');
  }, [sessionId, token]);

  /* ── Switch Chat Mode ── */
  const switchMode = (mode) => {
    setChatMode(mode);
    localStorage.setItem('tom_chat_mode', mode);
    // Create a fresh session for the chosen mode
    const s = createSession(mode);
    setSessionId(s.id);
    setMessages([]);
    setError('');
    setInput('');
  };

  /* Update one approval card in place (sent, edited, cancelled, replaced). list: 'emailDrafts' | 'githubChanges' */
  const patchCard = (list, id, patch) => setMessages(prev => prev.map(m => (
    m[list]?.some(d => d.id === id)
      ? { ...m, [list]: m[list].map(d => (d.id === id ? { ...d, ...patch } : d)) }
      : m
  )));

  /** Sends a message. Resolves to { reply, drafts, changes }, or { error } when it could not be answered. */
  const sendMessage = async (text, { keepInput = false } = {}) => {
    let finalInput = text;
    if (replyingTo) {
      finalInput = `> **Replying to:** ${replyingTo.substring(0, 60).replace(/\n/g, ' ')}...\n\n${text}`;
    }
    const trimmed = finalInput.trim();
    if ((!trimmed && attachments.length === 0) || loading) return { error: 'Wait for the current reply, then try again.' };

    const userMsg = {
      type: 'user', message: trimmed || `[Attached file: ${attachments[0]?.fileName}]`,
      timestamp: new Date().toISOString(), id: `u-${Date.now()}`,
    };
    setMessages(prev => [...prev, userMsg]);
    if (!keepInput) setInput('');
    setReplyingTo(null);
    const sentAttachments = attachments;
    setAttachments([]);
    setError('');
    setLoading(true);

    // Name a brand-new chat right away (placeholder), like ChatGPT/Claude
    const sessionBefore = getSession(sessionId);
    const isUntitled = !sessionBefore || !sessionBefore.title || sessionBefore.title === 'New Chat';
    const placeholderTitle = token && isUntitled && messages.length === 0
      ? quickTitle(trimmed || sentAttachments[0]?.fileName)
      : null;
    if (placeholderTitle) setSessionTitle(sessionId, placeholderTitle);

    try {
      let botText;
      if (token) {
        const res = await sendChatMessage(
          trimmed || `Please review the attached file: ${sentAttachments[0]?.fileName}`,
          sentAttachments, sessionId, selectedModel, chatMode
        );
        const { botResponse, timestamp, title, isNewConversation, emailDrafts, githubChanges, replacedDraftIds = [], replacedChangeIds = [] } = res.data.data;
        botText = botResponse;
        // Replace the placeholder with the AI-generated title (unless the user renamed it meanwhile)
        const current = getSession(sessionId);
        const userRenamed = placeholderTitle && current && current.title !== placeholderTitle;
        if (title && isNewConversation && !userRenamed) setSessionTitle(sessionId, title);
        else setSessionTitle(sessionId, null); // just move it to the top of the history
        const botMsg = { type: 'bot', message: botText, timestamp, id: `b-${Date.now()}`, emailDrafts, githubChanges };
        replacedDraftIds.forEach(id => patchCard('emailDrafts', id, { status: 'replaced' }));
        replacedChangeIds.forEach(id => patchCard('githubChanges', id, { status: 'replaced' }));
        setMessages(prev => [...prev, botMsg]);
        return { reply: botText, drafts: emailDrafts, changes: githubChanges };
      } else {
        botText = await generateGuestResponse(trimmed, selectedModel);
        const botMsg = { type: 'bot', message: botText, timestamp: new Date().toISOString(), id: `b-${Date.now()}` };
        addMessage(sessionId, userMsg);
        addMessage(sessionId, botMsg);
        const session = getSession(sessionId);
        if (session && session.messages.length <= 2) updateSessionTitle(sessionId, trimmed);
        setMessages(prev => [...prev, botMsg]);
        return { reply: botText };
      }
    } catch (err) {
      const errMsg = err.response?.data?.message || 'Failed to get response. Please try again.';
      setError(errMsg);
      setMessages(prev => prev.filter(m => m.id !== userMsg.id));
      if (placeholderTitle && getSession(sessionId)?.title === placeholderTitle) {
        setSessionTitle(sessionId, 'New Chat', { touch: false });
      }
      return { error: errMsg };
    } finally {
      setLoading(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(input); }
  };

  const handleSessionChange = (id) => {
    setSessionId(id);
    setCurrentId(id);
    const session = getSession(id);
    setMessages(session?.messages || []);
    setError('');
  };

  const handleNewChat = (session) => {
    setSessionId(session.id);
    setMessages([]);
    setError('');
    setInput('');
  };

  /* ── Voice ── */
  /** One spoken message: run it as an app command, or send it to the AI and return what to say back. */
  const handleSpoken = async (text) => {
    switch (matchVoiceCommand(text)) {
      case 'exit': return { exit: true };
      case 'newChat': handleNewChat(createSession(chatMode)); return { speak: 'New chat started.' };
      case 'tasks': navigate('/todos'); return { exit: true };
      case 'settings': navigate('/settings'); return { exit: true };
      case 'images': navigate('/image-gen'); return { exit: true };
      case 'connect': openConnect(); return { exit: true };
      default:
    }
    const { reply, drafts, changes, error: failed } = await sendMessage(text, { keepInput: true });
    if (failed) return { error: failed };
    // Voice can only prepare these; sending always takes a click on the card
    if (drafts?.length) return { speak: 'The email is ready on your screen. Check it, then press Send.' };
    if (changes?.length) return { speak: 'The code changes are ready on your screen. Check them, then press Create pull request.' };
    return { speak: reply };
  };

  const voice = useVoice({
    onDictated: (text) => setInput(prev => (prev.trim() ? `${prev.trimEnd()} ${text}` : text)),
    onSpoken: handleSpoken,
  });

  // The voice bar covers the end of the chat, so move the last message (and its buttons) above it
  const voiceOn = voice.phase !== 'off';
  useEffect(() => { if (voiceOn) scrollToBottom(); }, [voiceOn, scrollToBottom]);

  const showEmpty = messages.length === 0 && !loading;

  const firstName = ((getUser()?.name || getGuestProfile()?.name || '').trim().split(/\s+/)[0]) || '';

  /* ── Shared input bar ── */
  const renderInputBar = () => {
    const micOn = isRecording || voice.dictation === 'recording';
    const micLabel = voice.dictation === 'transcribing' ? 'Writing what you said' : micOn ? 'Stop recording' : 'Dictate a message';
    const MicIcon = voice.dictation === 'transcribing' ? Loader2 : micOn ? MicOff : Mic;
    const currentModelObj = availableModels.find(m => m.id === selectedModel) || availableModels[0] || DEFAULT_MODELS[0];

    return (
      <div className="chat-input-area-v2">
        {error && (
          <div className="alert alert-error" role="alert" style={{ margin: '0 0 10px', borderRadius: '12px', textAlign: 'left' }}>
            <AlertTriangle size={14} style={{ marginRight: 6, verticalAlign: 'middle' }} />
            {error}
          </div>
        )}
        {voice.error && (
          <div className="alert alert-error" role="alert" style={{ margin: '0 0 10px', borderRadius: '12px', textAlign: 'left' }}>
            <AlertTriangle size={14} style={{ marginRight: 6, verticalAlign: 'middle' }} />
            {voice.error}
          </div>
        )}
        {voiceOn && <VoiceBar voice={voice} />}
        {replyingTo && (
          <div className="reply-preview-box" style={{ background: '#12121a', padding: '8px 14px', borderRadius: '16px 16px 0 0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
            <span style={{ fontSize: '12px', color: '#a5f3fc', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'flex', alignItems: 'center', gap: '6px' }}>
              Replying to: {replyingTo.substring(0, 80).replace(/\n/g, ' ')}...
            </span>
            <button onClick={() => setReplyingTo(null)} style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', padding: '0 4px' }}>✕</button>
          </div>
        )}
        {attachments.length > 0 && (
          <div style={{ background: '#12121a', padding: '8px 14px', borderRadius: replyingTo ? '0' : '16px 16px 0 0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
            <span style={{ fontSize: '12px', color: '#a5f3fc', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Paperclip size={12} /> {attachments[0].fileName}
            </span>
            <button onClick={() => setAttachments([])} style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', padding: '0 4px' }}>✕</button>
          </div>
        )}

        <div className="chat-input-glow-wrap">
          <div className="chat-input-card">
            <textarea
              id="chat-input"
              ref={textareaRef}
              className="chat-input-v2"
              placeholder={chatMode === 'personal' ? 'Ask about your documents…' : 'Ask tom'}
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              rows={1}
              disabled={loading}
              aria-label="Chat message input"
            />

            <div className="chat-input-footer">
              <input type="file" ref={fileInputRef} hidden onChange={handleFileUpload} accept="image/*,application/pdf" />

              {/* "+" menu: everything extra lives here, so the bar stays simple */}
              <div className="chat-plus-wrap" ref={plusMenuRef}>
                <button
                  className={`chat-plus-btn${showPlusMenu ? ' open' : ''}`}
                  onClick={() => (showPlusMenu ? closePlusMenu() : setShowPlusMenu(true))}
                  disabled={loading}
                  type="button"
                  title="Add files and more"
                  aria-label="Add files and more"
                  aria-haspopup="menu"
                  aria-expanded={showPlusMenu}
                >
                  <Plus size={18} />
                </button>

                {showPlusMenu && (
                  <div className="chat-plus-menu" role="menu">
                    {plusView === 'main' ? (
                      <>
                        {chatMode === 'standard' && (
                          <button type="button" role="menuitem" className="chat-plus-item"
                            onClick={() => { closePlusMenu(); fileInputRef.current?.click(); }}>
                            <span className="chat-plus-icon"><Paperclip size={16} /></span>
                            <span className="chat-plus-text">
                              <span className="chat-plus-label">Add photos &amp; files</span>
                              <span className="chat-plus-desc">Images or PDF</span>
                            </span>
                          </button>
                        )}
                        {chatMode === 'standard' && (
                          <button type="button" role="menuitem" className="chat-plus-item"
                            onClick={() => { closePlusMenu(); navigate('/image-gen'); }}>
                            <span className="chat-plus-icon"><ImagePlus size={16} /></span>
                            <span className="chat-plus-text">
                              <span className="chat-plus-label">Generate image</span>
                              <span className="chat-plus-desc">Create a picture from text</span>
                            </span>
                          </button>
                        )}
                        <button type="button" role="menuitem" className="chat-plus-item"
                          onClick={() => { closePlusMenu(); setKbOpen(true); }}>
                          <span className="chat-plus-icon"><BookOpen size={16} /></span>
                          <span className="chat-plus-text">
                            <span className="chat-plus-label">Knowledge base</span>
                            <span className="chat-plus-desc">Upload documents to ask about</span>
                          </span>
                        </button>
                        {chatMode !== 'personal' && (
                          <button type="button" role="menuitem" className="chat-plus-item chat-plus-item--model"
                            onClick={() => setPlusView('models')}>
                            <span className="chat-plus-icon">{renderModelProviderIcon(currentModelObj, 16)}</span>
                            <span className="chat-plus-text">
                              <span className="chat-plus-label">Model</span>
                              <span className="chat-plus-desc">{currentModelObj.name}</span>
                            </span>
                            <ChevronRight size={15} className="chat-plus-chevron" />
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        <button type="button" className="chat-plus-back" onClick={() => setPlusView('main')}>
                          <ChevronLeft size={15} /> Choose model
                        </button>
                        <div className="chat-plus-models">
                          {availableModels.map(m => (
                            <button key={m.id} type="button" role="menuitemradio" aria-checked={selectedModel === m.id}
                              className={`chat-plus-item${selectedModel === m.id ? ' active' : ''}`}
                              onClick={() => {
                                setSelectedModel(m.id);
                                localStorage.setItem('tom_ai_model', m.id);
                                closePlusMenu();
                              }}>
                              <span className="chat-plus-icon">{renderModelProviderIcon(m, 15)}</span>
                              <span className="chat-plus-text">
                                <span className="chat-plus-label">{m.name}</span>
                                {m.desc ? <span className="chat-plus-desc">{m.desc}</span> : null}
                              </span>
                              {selectedModel === m.id && <Check size={14} className="chat-plus-chevron" />}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Model selector pill */}
              {chatMode !== 'personal' && (
                <div className="chat-model-select-wrapper chat-model-select--desktop" ref={modelDropdownRef}>
                  <button
                    className="chat-pill-btn"
                    onClick={toggleModelDropdown}
                    type="button"
                    title="Choose AI Model"
                  >
                    <span style={{ marginRight: '4px', display: 'inline-flex', alignItems: 'center' }}>
                      {renderModelProviderIcon(currentModelObj, 14)}
                    </span>
                    <span>{currentModelObj.shortName}</span>
                    <ChevronDown size={9} style={{ marginLeft: '1px', transform: showModelDropdown ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s ease' }} />
                  </button>

                  {showModelDropdown && (
                    <div className={`chat-model-dropdown${modelMenuPlacement.up ? ' chat-model-dropdown--up' : ''}`}>
                      <div className="chat-model-dropdown-header">Select AI Model</div>
                      <div className="chat-model-dropdown-list" style={{ maxHeight: modelMenuPlacement.maxHeight }}>
                        {availableModels.map(m => (
                          <button
                            key={m.id}
                            className={`chat-model-item ${selectedModel === m.id ? 'active' : ''}`}
                            onClick={() => {
                              setSelectedModel(m.id);
                              localStorage.setItem('tom_ai_model', m.id);
                              setShowModelDropdown(false);
                            }}
                            type="button"
                          >
                            <span className="chat-model-item-emoji">{renderModelProviderIcon(m, 13)}</span>
                            <div className="chat-model-item-body">
                              <div className="chat-model-item-name">
                                {m.name}
                                {m.providerName ? (
                                  <span className="chat-model-sim-badge" style={{ background: 'rgba(124,108,252,0.2)', color: '#a78bfa' }}>{m.providerName}</span>
                                ) : null}
                              </div>
                              <div className="chat-model-item-desc">{m.desc}</div>
                            </div>
                            {selectedModel === m.id && (
                              <span className="chat-model-item-check"><Check size={12} /></span>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Connected apps (Personal mode answers from documents only) */}
              {chatMode !== 'personal' && <ConnectedApps apps={connectedApps} />}

              <div className="chat-input-spacer" style={{ flex: 1 }} />

              {/* Voice: dictate into the box, or talk hands-free */}
              {!voiceOn && (
                <button
                  className={`chat-voice-btn-v2 ${micOn ? 'recording' : ''} ${voice.dictation === 'transcribing' ? 'busy' : ''}`}
                  onClick={token ? voice.toggleDictation : toggleRecording}
                  disabled={voice.dictation === 'transcribing' || (loading && !micOn)}
                  title={micLabel}
                  aria-label={micLabel}
                  type="button"
                >
                  <MicIcon size={16} />
                </button>
              )}
              {token && !voiceOn && (
                <button
                  className="chat-voice-btn-v2"
                  onClick={voice.startVoiceMode}
                  disabled={loading || voice.dictation !== 'off'}
                  title="Talk with tom.ai"
                  aria-label="Start voice mode"
                  type="button"
                >
                  <AudioLines size={16} />
                </button>
              )}

              {/* Send button */}
              <button
                id="chat-send-btn"
                className="chat-send-btn-v2"
                onClick={() => sendMessage(input)}
                disabled={loading || (!input.trim() && attachments.length === 0)}
                aria-label="Send message"
                type="button"
              >
                {loading ? (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <circle cx="12" cy="12" r="10" opacity="0.25" />
                    <path d="M12 2a10 10 0 0 1 10 10" strokeLinecap="round">
                      <animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="0.8s" repeatCount="indefinite" />
                    </path>
                  </svg>
                ) : (
                  <Send size={12} />
                )}
              </button>
            </div>
          </div>
        </div>

        <p className="chat-input-hint-mac">
          {chatMode === 'personal'
            ? 'Personal RAG mode — answers are grounded in your uploaded documents.'
            : 'tom.ai is an AI assistant and can make mistakes.'}
        </p>
      </div>
    );
  };

  const modeToggle = (
    <div className="rag-mode-toggle" style={{ marginLeft: '10px' }}>
      <button
        className={`rag-mode-btn standard ${chatMode === 'standard' ? 'active' : ''}`}
        onClick={() => chatMode !== 'standard' && switchMode('standard')}
        type="button"
        title="Standard AI Chat"
      >
        <Terminal size={11} />
        Chat
      </button>
      <button
        className={`rag-mode-btn personal ${chatMode === 'personal' ? 'active' : ''}`}
        onClick={() => chatMode !== 'personal' && switchMode('personal')}
        type="button"
        title="Personal RAG — ask questions from your documents"
      >
        <BookOpen size={11} />
        Personal
      </button>
    </div>
  );

  const rightExtra = chatMode === 'personal' ? (
    <>
      <span className="rag-active-indicator">
        <span className="rag-active-dot" />
        Personal
      </span>
      <button
        className="kb-nav-btn"
        onClick={() => setKbOpen(true)}
        title="Open Knowledge Base Manager"
        type="button"
      >
        <BookOpen size={12} />
        Knowledge Base
      </button>
    </>
  ) : null;

  return (
    <AppShell
      onSessionChange={handleSessionChange}
      onNewChat={handleNewChat}
      leftExtra={modeToggle}
      rightExtra={rightExtra}
      showConnect={chatMode === 'standard'}
      activeTab="/chat"
    >
        {/* ════ EMPTY STATE ════ */}
        {showEmpty ? (
          <div className="chat-empty-v2">
            <div className="chat-empty-content">

              {chatMode === 'personal' ? (
                <div className="rag-personal-empty">
                  <AnimatedLogo size="lg" className="chat-welcome-logo" />
                  <h2>Ask from your documents</h2>
                  <p>
                    Upload files to your knowledge base, then ask questions grounded in your content.
                  </p>
                  <button className="rag-open-kb-btn" onClick={() => setKbOpen(true)} type="button">
                    <Upload size={14} />
                    Open Knowledge Base
                  </button>
                  <div className="chat-center-input" style={{ marginTop: '24px' }}>
                    {renderInputBar()}
                  </div>
                </div>
              ) : (
                <>
                  <div className="chat-hero">
                    <AnimatedLogo size="md" className="chat-hero-logo" />
                    <h1 className="chat-empty-title">
                      {firstName ? <><span className="chat-hero-hi">Hi {firstName},</span><br /></> : null}
                      What's on your mind?
                    </h1>
                  </div>

                  <div className="chat-starters" role="list">
                    {STARTERS.map(({ icon: Icon, label, prompt }) => (
                      <button
                        key={label}
                        type="button"
                        role="listitem"
                        className="chat-starter"
                        onClick={() => sendMessage(prompt)}
                        disabled={loading}
                      >
                        <Icon size={18} className="chat-starter-icon" />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>

                  <div className="chat-center-input">
                    {renderInputBar()}
                  </div>
                </>
              )}

            </div>
          </div>

        ) : (
          /* ════ CHAT STATE ════ */
          <div className="chat-body-v2">
            <div className="chat-messages-v2" aria-live="polite" aria-label="Chat messages">
              {messages.map(msg => (
                <ChatMessage
                  key={msg.id}
                  type={msg.type}
                  message={msg.message}
                  timestamp={msg.timestamp}
                  onReply={setReplyingTo}
                  attachments={msg.attachments}
                  emailDrafts={msg.emailDrafts}
                  onDraftChange={d => patchCard('emailDrafts', d.id, d)}
                  githubChanges={msg.githubChanges}
                  onGithubChange={c => patchCard('githubChanges', c.id, c)}
                />
              ))}
              {loading && (
                <div className="message-row bot">
                  <div className="message-content-wrap">
                    <div className="chat-typing-indicator" aria-label="tom.ai is typing">
                      <div className="typing-dot" /><div className="typing-dot" /><div className="typing-dot" />
                    </div>
                  </div>
                </div>
              )}
              <div ref={messagesEndRef} className={voiceOn ? 'voice-bar-space' : undefined} />
            </div>

            <div className="chat-bottom-input">
              {renderInputBar()}
            </div>
          </div>
        )}

      {kbOpen && <KnowledgeBasePanel onClose={() => setKbOpen(false)} onUploadSuccess={onDocumentUploaded} />}
    </AppShell>
  );
};

export default Chat;
