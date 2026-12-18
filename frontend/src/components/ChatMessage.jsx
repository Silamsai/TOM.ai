import React from 'react';
import { formatTime } from '../utils/validators';
import { CornerUpLeft, Copy, FileText, Check, Paperclip, Download, ZoomIn, X } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import '../styles/components.css';
import { jsPDF } from 'jspdf';
import EmailDraftCard from './EmailDraftCard';
import GithubChangeCard from './GithubChangeCard';

const CodeBlock = ({ lang, code }) => {
  const [copied, setCopied] = React.useState(false);

  const handleCopy = () => {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code)
        .then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        })
        .catch(err => {
          console.error('Failed to copy text: ', err);
          fallbackCopy();
        });
    } else {
      fallbackCopy();
    }
  };

  const fallbackCopy = () => {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = code;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Fallback copy failed', err);
    }
  };

  return (
    <div className="msg-code-container">
      <div className="msg-code-header">
        <span className="msg-code-lang">{lang || 'code'}</span>
        <button className="msg-code-copy-btn" onClick={handleCopy}>
          {copied ? (
            <>
              <Check size={12} style={{ marginRight: '4px' }} />
              Copied!
            </>
          ) : (
            <>
              <Copy size={12} style={{ marginRight: '4px' }} />
              Copy
            </>
          )}
        </button>
      </div>
      <pre className="msg-code-block">
        <code>{code}</code>
      </pre>
    </div>
  );
};

/* Markdown → React, ChatGPT-style (headings, lists, tables, rules, code, links, images) */
const MarkdownBody = ({ text, onImageClick }) => (
  <ReactMarkdown
    remarkPlugins={[remarkGfm]}
    components={{
      pre: ({ children }) => {
        const child = React.Children.toArray(children)[0];
        const cls = child?.props?.className || '';
        const lang = (/language-([\w+-]+)/.exec(cls) || [])[1] || '';
        const code = String(child?.props?.children ?? '').replace(/\n$/, '');
        return <CodeBlock lang={lang} code={code} />;
      },
      code: ({ className, children }) => <code className={`msg-inline-code ${className || ''}`.trim()}>{children}</code>,
      a: ({ href, children }) => (
        <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
      ),
      img: ({ src, alt }) => (
        <span className="chat-msg-img-container" onClick={() => onImageClick && onImageClick(src)}>
          <img src={src} alt={alt || ''} loading="lazy" />
          <span className="chat-msg-img-hover-overlay">
            <ZoomIn size={20} color="#fff" />
          </span>
        </span>
      ),
      table: ({ children }) => (
        <div className="md-table-wrap"><table>{children}</table></div>
      ),
    }}
  >
    {text || ''}
  </ReactMarkdown>
);

const renderAttachments = (attachments) => {
  if (!attachments || attachments.length === 0) return null;
  return (
    <div className="msg-attachments-container" style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '8px', maxWidth: '100%' }}>
      {attachments.map((att, i) => {
        const isImage = att.inlineData?.mimeType?.startsWith('image/');
        if (isImage) {
          const imgSrc = `data:${att.inlineData.mimeType};base64,${att.inlineData.data}`;
          return (
            <div key={i} className="msg-attachment-image-wrap" style={{ position: 'relative', borderRadius: '8px', overflow: 'hidden', border: '1px solid rgba(255,255,255,0.1)', maxWidth: '320px', maxHeight: '320px' }}>
              <img
                src={imgSrc}
                alt={att.fileName || "Uploaded image"}
                style={{ width: '100%', height: 'auto', maxHeight: '320px', objectFit: 'contain', display: 'block' }}
              />
            </div>
          );
        } else {
          return (
            <div key={i} className="msg-attachment-file-pill" style={{ display: 'flex', alignItems: 'center', gap: '6px', background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)', padding: '6px 12px', borderRadius: '100px', fontSize: '12px', color: '#a5f3fc', width: 'fit-content' }}>
              <Paperclip size={12} />
              <span>{att.fileName || 'Attached file'}</span>
            </div>
          );
        }
      })}
    </div>
  );
};

const ChatMessage = ({ message, type, timestamp, onReply, attachments, emailDrafts, onDraftChange, githubChanges, onGithubChange }) => {
  const [copied, setCopied] = React.useState(false);
  const [lightboxUrl, setLightboxUrl] = React.useState(null);

  const isUser = type === 'user';

  const downloadPDF = () => {
    try {
      const doc = new jsPDF({
        orientation: 'p',
        unit: 'mm',
        format: 'a4'
      });

      // Style A4 PDF
      doc.setFont("Helvetica", "bold");
      doc.setFontSize(18);
      doc.setTextColor(33, 33, 33);
      doc.text("TOM.AI Assistant Response", 14, 20);

      doc.setFont("Helvetica", "normal");
      doc.setFontSize(9);
      doc.setTextColor(120, 120, 120);
      doc.text(`Generated: ${new Date().toLocaleString()}`, 14, 26);
      doc.line(14, 28, 196, 28);

      doc.setFontSize(10.5);
      doc.setTextColor(50, 50, 50);

      // Clean markdown tags for the PDF
      const cleanMessage = message
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/^\s*[-*_]{3,}\s*$/gm, '')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/\*\*(.*?)\*\*/g, '$1')
        .replace(/\*(.*?)\*/g, '$1')
        .replace(/`(.*?)`/g, '$1');

      const splitText = doc.splitTextToSize(cleanMessage, 180);

      let y = 36;
      const pageHeight = 275;

      splitText.forEach(line => {
        if (y > pageHeight) {
          doc.addPage();
          y = 20;
        }
        doc.text(line, 14, y);
        y += 6.5;
      });

      doc.save(`tom-ai-response-${Date.now()}.pdf`);
    } catch (err) {
      console.error("Failed to generate PDF:", err);
      alert("Error generating PDF: " + err.message);
    }
  };

  const handleDownloadImage = (e, url) => {
    e.stopPropagation();
    const a = document.createElement('a');
    a.href = url;
    a.download = `tomai-image-${Date.now()}.jpg`;
    a.target = '_blank';
    a.click();
  };

  const handleCopy = () => {
    const done = () => { setCopied(true); setTimeout(() => setCopied(false), 1500); };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(message).then(done).catch(() => { });
  };

  return (
    <div className={`message-row ${isUser ? 'user' : 'bot'}`}>
      <div className="message-content-wrap">
        {isUser ? (
          <div className="message-bubble">
            {message}
            {renderAttachments(attachments)}
          </div>
        ) : (
          <div className="message-markdown">
            <MarkdownBody text={message} onImageClick={setLightboxUrl} />
            {renderAttachments(attachments)}
          </div>
        )}
        {(emailDrafts || []).map(d => <EmailDraftCard key={d.id} draft={d} onChange={onDraftChange} />)}
        {(githubChanges || []).map(c => <GithubChangeCard key={c.id} change={c} onChange={onGithubChange} />)}

        <div className="message-actions">
          <button type="button" className="msg-action-btn" onClick={handleCopy} title={copied ? 'Copied' : 'Copy'} aria-label="Copy message">
            {copied ? <Check size={15} /> : <Copy size={15} />}
          </button>
          {onReply && (
            <button type="button" className="msg-action-btn" onClick={() => onReply(message)} title="Reply" aria-label="Reply to message">
              <CornerUpLeft size={15} />
            </button>
          )}
          {!isUser && (
            <button type="button" className="msg-action-btn" onClick={downloadPDF} title="Export as PDF" aria-label="Export as PDF">
              <FileText size={15} />
            </button>
          )}
          {timestamp && <span className="message-meta">{formatTime(timestamp)}</span>}
        </div>
      </div>

      {/* Glassmorphic Lightbox overlay */}
      {lightboxUrl && (
        <div
          className="img-lightbox-overlay"
          onClick={() => setLightboxUrl(null)}
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            width: '100vw',
            height: '100vh',
            backgroundColor: 'rgba(5, 5, 8, 0.9)',
            backdropFilter: 'blur(16px)',
            WebkitBackdropFilter: 'blur(16px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            cursor: 'zoom-out'
          }}
        >
          <div
            style={{
              position: 'relative',
              maxWidth: '90%',
              maxHeight: '90%',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              animation: 'scaleIn 0.25s cubic-bezier(0.34, 1.56, 0.64, 1)'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={lightboxUrl}
              alt="Zoomed"
              style={{
                maxWidth: '100%',
                maxHeight: '80vh',
                objectFit: 'contain',
                borderRadius: '12px',
                boxShadow: '0 24px 50px rgba(0, 0, 0, 0.6)',
                border: '1px solid rgba(255, 255, 255, 0.1)'
              }}
            />
            <div style={{ marginTop: '16px', display: 'flex', gap: '12px', alignItems: 'center' }}>
              <button
                onClick={(e) => handleDownloadImage(e, lightboxUrl)}
                style={{
                  background: 'linear-gradient(135deg, #2e2e2e, #1c1c1c)',
                  color: '#fff',
                  border: 'none',
                  padding: '10px 24px',
                  borderRadius: '30px',
                  cursor: 'pointer',
                  fontWeight: 600,
                  fontSize: '13px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  boxShadow: '0 4px 15px rgba(124, 108, 252, 0.3)',
                  transition: 'transform 0.2s ease'
                }}
                className="img-lb-action-btn"
              >
                <Download size={14} />
                Download
              </button>
              <button
                onClick={() => setLightboxUrl(null)}
                style={{
                  background: 'rgba(255, 255, 255, 0.08)',
                  border: '1px solid rgba(255, 255, 255, 0.12)',
                  color: 'rgba(255, 255, 255, 0.8)',
                  padding: '10px 20px',
                  borderRadius: '30px',
                  cursor: 'pointer',
                  fontWeight: 600,
                  fontSize: '13px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                <X size={14} />
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ChatMessage;
