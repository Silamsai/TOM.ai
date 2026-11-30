/**
 * geminiService.js (name kept for import compatibility)
 * Chat orchestration on Groq (OpenAI-compatible API, tool calling).
 * Get an API key: https://console.groq.com/keys  -> GROQ_API_KEY
 * Optional: OPENAI_API_KEY (gpt-* models), ANTHROPIC_API_KEY (claude-* models)
 */

const { groqChat, isGroqModel, DEFAULT_GROQ_MODEL, FALLBACK_GROQ_MODELS } = require('./aiClient');
const { getConnectorTools } = require('./connectors');
const { isAbusive, fallbackAbuseReply, abuseSystemPrompt } = require('./conduct');
const ChatHistory = require('../models/ChatHistory');
const Task = require('../models/Task');
const { searchPersonalDocuments } = require('./ragService');
const { buildRAGContext } = require('./ragService');
const fs = require('node:fs');
const axios = require('axios');
const User = require('../models/User');
const emailService = require('./emailService');

// ---- Google API & Scope Integration Tools ------------------------
const gmailToolDeclaration = {
  name: 'search_gmail_emails',
  description: 'Search or view user emails from Gmail. Returns list of messages including sender, subject, date, and snippet.',
  parameters: {
    type: 'OBJECT',
    properties: {
      query: {
        type: 'STRING',
        description: 'Gmail search query syntax (e.g. "from:boss", "subject:urgent", "is:starred", "after:2026/01/01") or search terms.'
      },
      maxResults: {
        type: 'INTEGER',
        description: 'Maximum number of emails to retrieve (default: 5, max: 10).'
      }
    },
    required: []
  }
};

const getEmailDetailDeclaration = {
  name: 'get_gmail_email_details',
  description: 'Retrieve the detailed content/body of a specific email by its unique message ID.',
  parameters: {
    type: 'OBJECT',
    properties: {
      messageId: {
        type: 'STRING',
        description: 'The unique message ID of the email to retrieve.'
      }
    },
    required: ['messageId']
  }
};

const calendarListDeclaration = {
  name: 'list_calendar_events',
  description: 'Retrieve upcoming calendar events from Google Calendar. Returns event summaries, descriptions, start/end times.',
  parameters: {
    type: 'OBJECT',
    properties: {
      timeMin: {
        type: 'STRING',
        description: 'Lower bound (inclusive) for an event\'s end time in ISO 8601 format (e.g., 2026-07-21T00:00:00Z). Defaults to current time.'
      },
      maxResults: {
        type: 'INTEGER',
        description: 'Maximum number of events to return (default: 5, max: 15).'
      }
    },
    required: []
  }
};

const calendarCreateDeclaration = {
  name: 'create_calendar_event',
  description: 'Create a new event in the user\'s Google Calendar.',
  parameters: {
    type: 'OBJECT',
    properties: {
      summary: {
        type: 'STRING',
        description: 'The title/summary of the calendar event.'
      },
      description: {
        type: 'STRING',
        description: 'A detailed description of the event.'
      },
      startTime: {
        type: 'STRING',
        description: 'Start time in ISO format (e.g. 2026-07-21T18:00:00+05:30).'
      },
      endTime: {
        type: 'STRING',
        description: 'End time in ISO format (e.g. 2026-07-21T19:00:00+05:30).'
      }
    },
    required: ['summary', 'startTime', 'endTime']
  }
};

const tasksListDeclaration = {
  name: 'list_google_tasks',
  description: 'List current tasks in the user\'s Google Tasks lists.',
  parameters: {
    type: 'OBJECT',
    properties: {
      maxResults: {
        type: 'INTEGER',
        description: 'Maximum number of tasks to retrieve.'
      }
    },
    required: []
  }
};

const tasksCreateDeclaration = {
  name: 'create_google_task',
  description: 'Create a new task in Google Tasks.',
  parameters: {
    type: 'OBJECT',
    properties: {
      title: {
        type: 'STRING',
        description: 'The title/name of the task.'
      },
      notes: {
        type: 'STRING',
        description: 'Details or description of the task.'
      }
    },
    required: ['title']
  }
};

const driveSearchDeclaration = {
  name: 'search_google_drive',
  description: "Search the user's Google Drive files by name or content. Returns file ids, names, types and links.",
  parameters: {
    type: 'OBJECT',
    properties: {
      query: { type: 'STRING', description: 'Words to look for in file names or contents. Empty lists recent files.' },
      maxResults: { type: 'INTEGER', description: 'Maximum number of files (default 10, max 20).' }
    },
    required: []
  }
};

const driveReadDeclaration = {
  name: 'read_google_drive_file',
  description: 'Read the text content of a Google Drive file (Docs, Sheets, Slides, text files) by its file id.',
  parameters: {
    type: 'OBJECT',
    properties: {
      fileId: { type: 'STRING', description: 'The Drive file id (from search_google_drive).' }
    },
    required: ['fileId']
  }
};

const hasServiceAccess = (user, service) => {
  if (!user) return false;
  return !!(user.permissions?.[service] && (user.tokens?.[service] || user.googleToken));
};

const getServiceAccessToken = (user, service) => {
  if (!user) return null;
  return user.tokens?.[service] || user.googleToken || null;
};

// ---- Google API Helpers ------------------------
const refreshGoogleToken = async (user) => {
  console.log('[Google Auth] Access token expired, attempting refresh...');
  const refreshRes = await axios.post('https://oauth2.googleapis.com/token', {
    client_id: process.env.GOOGLE_CLIENT_ID,
    client_secret: process.env.GOOGLE_CLIENT_SECRET,
    refresh_token: user.googleRefreshToken,
    grant_type: 'refresh_token',
  });
  const newToken = refreshRes.data.access_token;

  // Update user inside DB
  const dbUser = await User.findById(user._id);
  if (dbUser) {
    dbUser.googleToken = newToken;
    if (dbUser.tokens) {
      for (const service of ['gmail', 'calendar', 'tasks', 'drive']) {
        if (dbUser.permissions?.[service]) {
          dbUser.tokens[service] = newToken;
        }
      }
    }
    await dbUser.save({ validateBeforeSave: false });
  }

  user.googleToken = newToken;
  user.tokens = user.tokens || {};
  for (const service of ['gmail', 'calendar', 'tasks', 'drive']) {
    if (user.permissions?.[service]) {
      user.tokens[service] = newToken;
    }
  }
};

const makeGoogleRequestWithRetry = async (user, url, params = {}, service = 'gmail') => {
  try {
    const accessToken = getServiceAccessToken(user, service);
    if (!accessToken) {
      throw new Error(`${service} is not connected. Please reconnect Google services.`);
    }
    const headers = { Authorization: `Bearer ${accessToken}` };
    const res = await axios.get(url, { headers, params });
    return res.data;
  } catch (err) {
    if (err.response?.status === 401 && user.googleRefreshToken) {
      try {
        await refreshGoogleToken(user);
        const refreshedToken = getServiceAccessToken(user, service);
        const headers = { Authorization: `Bearer ${refreshedToken}` };
        const res = await axios.get(url, { headers, params });
        return res.data;
      } catch (refreshErr) {
        console.error('[Google Auth] Token refresh unsuccessful:', refreshErr.message);
        throw new Error('Google connection expired. Please login again.');
      }
    } else {
      throw err;
    }
  }
};

const getGmailEmailsHelper = async (user, query = '', maxResults = 5) => {
  const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';
  const listData = await makeGoogleRequestWithRetry(user, `${GMAIL_API}/messages`, { q: query, maxResults }, 'gmail');
  const messages = listData.messages || [];
  if (messages.length === 0) return [];

  const details = await Promise.all(
    messages.slice(0, maxResults).map(async ({ id }) => {
      try {
        const msgDetail = await makeGoogleRequestWithRetry(user, `${GMAIL_API}/messages/${id}`, {
          format: 'metadata',
          metadataHeaders: ['From', 'Subject', 'Date']
        }, 'gmail');
        const headers = msgDetail.payload?.headers || [];
        const getHeader = (name) => headers.find(h => h.name === name)?.value || '';
        return {
          id,
          from: getHeader('From'),
          subject: getHeader('Subject'),
          date: getHeader('Date'),
          snippet: msgDetail.snippet || '',
        };
      } catch (e) {
        return null;
      }
    })
  );
  return details.filter(Boolean);
};

const getGmailEmailDetailHelper = async (user, messageId) => {
  const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';
  const msgDetail = await makeGoogleRequestWithRetry(user, `${GMAIL_API}/messages/${messageId}`, {
    format: 'full'
  }, 'gmail');

  let body = '';
  const payload = msgDetail.payload;

  if (payload) {
    if (payload.body && payload.body.data) {
      body = Buffer.from(payload.body.data, 'base64').toString('utf-8');
    } else if (payload.parts) {
      const txtPart = payload.parts.find(p => p.mimeType === 'text/plain');
      if (txtPart && txtPart.body && txtPart.body.data) {
        body = Buffer.from(txtPart.body.data, 'base64').toString('utf-8');
      } else {
        const firstPart = payload.parts[0];
        if (firstPart && firstPart.body && firstPart.body.data) {
          body = Buffer.from(firstPart.body.data, 'base64').toString('utf-8');
        }
      }
    }
  }

  const headers = msgDetail.payload?.headers || [];
  const getHeader = (name) => headers.find(h => h.name === name)?.value || '';

  return {
    id: messageId,
    from: getHeader('From'),
    subject: getHeader('Subject'),
    date: getHeader('Date'),
    body: body.substring(0, 5000),
    snippet: msgDetail.snippet || ''
  };
};

const listCalendarEventsHelper = async (user, timeMin = '', maxResults = 5) => {
  const minTime = timeMin || new Date().toISOString();
  const url = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
  const data = await makeGoogleRequestWithRetry(user, url, {
    timeMin: minTime,
    maxResults,
    singleEvents: true,
    orderBy: 'startTime'
  }, 'calendar');
  return (data.items || []).map(event => ({
    id: event.id,
    summary: event.summary,
    description: event.description || '',
    start: event.start?.dateTime || event.start?.date,
    end: event.end?.dateTime || event.end?.date,
    htmlLink: event.htmlLink
  }));
};

const createCalendarEventHelper = async (user, summary, description = '', startTime, endTime) => {
  const url = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
  const accessToken = getServiceAccessToken(user, 'calendar');
  const headers = { Authorization: `Bearer ${accessToken}` };

  const body = {
    summary,
    description,
    start: { dateTime: startTime },
    end: { dateTime: endTime }
  };

  try {
    const res = await axios.post(url, body, { headers });
    return res.data;
  } catch (err) {
    if (err.response?.status === 401 && user.googleRefreshToken) {
      await refreshGoogleToken(user);
      const refreshedToken = getServiceAccessToken(user, 'calendar');
      const headers = { Authorization: `Bearer ${refreshedToken}` };
      const res = await axios.post(url, body, { headers });
      return res.data;
    } else {
      throw err;
    }
  }
};

const listGoogleTasksHelper = async (user, maxResults = 10) => {
  const url = 'https://tasks.googleapis.com/v1/lists/@default/tasks';
  const data = await makeGoogleRequestWithRetry(user, url, { maxResults }, 'tasks');
  return (data.items || []).map(task => ({
    id: task.id,
    title: task.title,
    notes: task.notes || '',
    status: task.status,
    due: task.due
  }));
};

const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';

const searchDriveHelper = async (user, query = '', maxResults = 10) => {
  const safe = String(query || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const q = safe ? `(name contains '${safe}' or fullText contains '${safe}') and trashed = false` : 'trashed = false';
  const data = await makeGoogleRequestWithRetry(user, DRIVE_API, {
    q,
    pageSize: maxResults,
    orderBy: safe ? undefined : 'modifiedTime desc',
    fields: 'files(id,name,mimeType,modifiedTime,webViewLink,owners(displayName))',
  }, 'drive');
  return (data.files || []).map((f) => ({
    id: f.id,
    name: f.name,
    type: f.mimeType,
    modified: f.modifiedTime,
    owner: f.owners?.[0]?.displayName,
    link: f.webViewLink,
  }));
};

const readDriveFileHelper = async (user, fileId) => {
  const meta = await makeGoogleRequestWithRetry(user, `${DRIVE_API}/${encodeURIComponent(fileId)}`, { fields: 'id,name,mimeType,webViewLink,size' }, 'drive');
  const exportTypes = {
    'application/vnd.google-apps.document': 'text/plain',
    'application/vnd.google-apps.spreadsheet': 'text/csv',
    'application/vnd.google-apps.presentation': 'text/plain',
  };
  let content;
  if (exportTypes[meta.mimeType]) {
    content = await makeGoogleRequestWithRetry(user, `${DRIVE_API}/${encodeURIComponent(fileId)}/export`, { mimeType: exportTypes[meta.mimeType] }, 'drive');
  } else if (/^text\/|json|xml|csv|markdown/.test(meta.mimeType || '')) {
    content = await makeGoogleRequestWithRetry(user, `${DRIVE_API}/${encodeURIComponent(fileId)}`, { alt: 'media' }, 'drive');
  } else {
    return { name: meta.name, type: meta.mimeType, link: meta.webViewLink, note: 'This file type cannot be read as text (e.g. PDF, image). Share the link instead.' };
  }
  const text = typeof content === 'string' ? content : JSON.stringify(content);
  return { name: meta.name, type: meta.mimeType, link: meta.webViewLink, content: text.length > 12000 ? `${text.slice(0, 12000)}\n…[truncated]` : text };
};

const createGoogleTaskHelper = async (user, title, notes = '') => {
  const url = 'https://tasks.googleapis.com/v1/lists/@default/tasks';
  const accessToken = getServiceAccessToken(user, 'tasks');
  const headers = { Authorization: `Bearer ${accessToken}` };
  const body = { title, notes };

  try {
    const res = await axios.post(url, body, { headers });
    return res.data;
  } catch (err) {
    if (err.response?.status === 401 && user.googleRefreshToken) {
      await refreshGoogleToken(user);
      const refreshedToken = getServiceAccessToken(user, 'tasks');
      const headers = { Authorization: `Bearer ${refreshedToken}` };
      const res = await axios.post(url, body, { headers });
      return res.data;
    } else {
      throw err;
    }
  }
};

/** Converts a Gemini-style declaration (OBJECT/STRING types) into an OpenAI/Groq tool. */
const lowerTypes = (schema) => {
  if (!schema || typeof schema !== 'object') return schema;
  const out = Array.isArray(schema) ? [] : {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'type' && typeof v === 'string') out[k] = v.toLowerCase();
    else if (k === 'required' && Array.isArray(v)) out[k] = v;
    else out[k] = (v && typeof v === 'object') ? lowerTypes(v) : v;
  }
  return out;
};

const toGroqTool = (decl) => ({
  type: 'function',
  function: {
    name: decl.name,
    description: decl.description,
    parameters: lowerTypes(decl.parameters || { type: 'OBJECT', properties: {} }),
  },
});

/** Calls OpenAI directly (only for gpt-* models when OPENAI_API_KEY is set). */
const callOpenAI = async (model, userMessage, history, systemPrompt) => {
  const apiKey = process.env.OPENAI_API_KEY;

  const messages = [
    { role: 'system', content: systemPrompt }
  ];

  history.forEach(h => {
    messages.push({ role: 'user', content: h.userMessage || '' });
    messages.push({ role: 'assistant', content: h.claudeResponse || '' });
  });

  const textMsg = typeof userMessage === 'object' && userMessage.text ? userMessage.text : String(userMessage);

  if (typeof userMessage === 'object' && userMessage.attachments && userMessage.attachments.length > 0) {
    const userContent = [
      { type: 'text', text: textMsg }
    ];
    userMessage.attachments.forEach(att => {
      if (att.inlineData && att.inlineData.mimeType.startsWith('image/')) {
        userContent.push({
          type: 'image_url',
          image_url: {
            url: `data:${att.inlineData.mimeType};base64,${att.inlineData.data}`
          }
        });
      }
    });
    messages.push({ role: 'user', content: userContent });
  } else {
    messages.push({ role: 'user', content: textMsg });
  }

  const res = await axios.post('https://api.openai.com/v1/chat/completions', {
    model: model || 'gpt-4o',
    messages,
    max_tokens: 2048
  }, {
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    }
  });

  const choice = res.data.choices[0];
  return {
    response: choice.message.content,
    usage: {
      input: res.data.usage?.prompt_tokens || 0,
      output: res.data.usage?.completion_tokens || 0
    }
  };
};

const callAnthropic = async (model, userMessage, history, systemPrompt) => {
  const apiKey = process.env.ANTHROPIC_API_KEY;

  const messages = [];

  history.forEach(h => {
    messages.push({ role: 'user', content: h.userMessage || '' });
    messages.push({ role: 'assistant', content: h.claudeResponse || '' });
  });

  const textMsg = typeof userMessage === 'object' && userMessage.text ? userMessage.text : String(userMessage);

  if (typeof userMessage === 'object' && userMessage.attachments && userMessage.attachments.length > 0) {
    const userContent = [
      { type: 'text', text: textMsg }
    ];
    userMessage.attachments.forEach(att => {
      if (att.inlineData && att.inlineData.mimeType.startsWith('image/')) {
        userContent.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: att.inlineData.mimeType,
            data: att.inlineData.data
          }
        });
      }
    });
    messages.push({ role: 'user', content: userContent });
  } else {
    messages.push({ role: 'user', content: textMsg });
  }

  const res = await axios.post('https://api.anthropic.com/v1/messages', {
    model: model || 'claude-3-5-sonnet-20241022',
    system: systemPrompt,
    messages,
    max_tokens: 2048
  }, {
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json'
    }
  });

  return {
    response: res.data.content[0].text,
    usage: {
      input: res.data.usage?.input_tokens || 0,
      output: res.data.usage?.output_tokens || 0
    }
  };
};

const processTaskCreation = async (userId, responseText, user) => {
  const match = responseText.match(/<create_task>([\s\S]*?)<\/create_task>/);
  if (!match) return { cleanText: responseText };

  let cleanText = responseText.replace(/<create_task>[\s\S]*?<\/create_task>/g, '').trim();
  const jsonStr = match[1].trim();

  try {
    const data = JSON.parse(jsonStr);
    if (!data.taskName) {
      return { cleanText: cleanText + "\n\n*(Failed to create task: Task name is required.)*" };
    }

    const { indexTask } = require('./ragService');

    // Find the user's email
    let userEmail = user?.email;
    if (!userEmail) {
      const userDoc = await User.findById(userId);
      userEmail = userDoc?.email;
    }

    const task = await Task.create({
      userId,
      taskName: data.taskName.trim(),
      description: data.description?.trim() || '',
      dueDate: data.dueDate ? new Date(data.dueDate) : undefined,
      reminderTime: data.reminderTime || undefined,
      reminderSet: !!data.reminderTime,
      priority: data.priority || 'medium',
      tags: data.tags || []
    });

    // Index task in RAG
    try {
      await indexTask(userId, task);
    } catch (ragErr) {
      console.error('[RAG] Index task error during AI creation:', ragErr.message);
    }

    // Send email alert
    let emailStatus = "";
    if (userEmail && emailService.sendTaskCreatedEmail) {
      try {
        await emailService.sendTaskCreatedEmail(userEmail, task);
        emailStatus = "An alert email has been sent to you.";
      } catch (mailErr) {
        console.error('[Email] Failed to send task created email:', mailErr.message);
        emailStatus = "Could not send the email alert.";
      }
    }

    const formattedDate = task.dueDate ? ` (Due: ${new Date(task.dueDate).toLocaleDateString()})` : '';
    const confirmation = `\n\nTask created: **${task.taskName}**${formattedDate} with **${task.priority}** priority. ${emailStatus}`;
    return { cleanText: cleanText + confirmation };
  } catch (err) {
    console.error('[Task Creation] Failed to parse JSON or save task:', err.message);
    return { cleanText: cleanText + "\n\n*(Failed to create task: Invalid details format.)*" };
  }
};

/**
 * Sends a user message to the AI (Groq by default) and returns the response.
 */
const sendMessage = async (userId, userMessage, user, selectedModel = DEFAULT_GROQ_MODEL, mode = 'standard', conversationId = null) => {
  // Fetch recent history of THIS conversation only, so a new chat starts fresh
  // and earlier unrelated chats don't leak into the reply.
  let formattedHistory = [];
  let rawHistory = [];
  try {
    const historyFilter = conversationId ? { userId, conversationId } : { userId };
    rawHistory = await ChatHistory.find(historyFilter)
      .sort({ timestamp: -1 })
      .limit(8)
      .lean();

    // Reverse history to chronological order (oldest to newest)
    const chronologicalHistory = rawHistory.reverse();

    formattedHistory = chronologicalHistory.map(h => [
      { role: 'user', content: h.userMessage || '' },
      { role: 'assistant', content: h.claudeResponse || '' }
    ]).flat();
  } catch (error) {
    console.error('[Chat] Failed to fetch chat history context:', error.message);
  }

  // Rude/abusive message aimed at the assistant: answer calmly with a focused
  // prompt (no tools, no RAG, no persona) so it never gets treated as a "topic".
  const rawUserText = (typeof userMessage === 'object' && userMessage.text ? userMessage.text : String(userMessage))
    .replace(/^>\s*\*\*Replying to:\*\*.*(\n|$)/i, '').trim();
  if (isAbusive(rawUserText)) {
    const chronological = rawHistory; // already reversed to oldest → newest above
    let streak = 1;
    for (let i = chronological.length - 1; i >= 0 && isAbusive(chronological[i].userMessage); i--) streak++;
    const lastAssistantReply = chronological.length ? chronological[chronological.length - 1].claudeResponse : '';
    return replyToAbuse(rawUserText, { name: user?.name?.split(' ')[0], lastAssistantReply, streak }, selectedModel);
  }

  // Groq models to try, in order (selected model first)
  const models = [];
  if (isGroqModel(selectedModel)) models.push(selectedModel);
  for (const m of FALLBACK_GROQ_MODELS) if (!models.includes(m)) models.push(m);

  // Retrieve relevant personal context (RAG)
  const userText = typeof userMessage === 'object' && userMessage.text ? userMessage.text : String(userMessage);
  let ragContext = '';
  if (mode === 'personal') {
    const results = await searchPersonalDocuments(userId, userText, 6);
    if (results.length > 0) {
      const contextLines = results.map(
        (r, i) => `[Document: ${r.metadata?.fileName || 'source'}, Chunk: ${r.metadata?.chunkIndex || i + 1}]: ${r.content}`
      );
      ragContext = `\n\nCRITICAL CONTEXT FROM USER UPLOADED DOCUMENTS:\n${contextLines.join('\n\n')}\n\nINSTRUCTION: You must base your answer ONLY on the context above. State the name of the file/document where the information was found. If the answer cannot be found in the context, say: "I couldn't find the answer in your uploaded documents."`;
    } else {
      ragContext = `\n\nNo uploaded documents found in user's personal RAG pipeline. Tell the user politely that they need to upload documents first in the Knowledge Base panel to ask questions here.`;
    }
  } else {
    ragContext = await buildRAGContext(userId, userText);
  }

  const persona = user?.aiPersona || 'professional';
  let personaGuideline = '';
  if (persona === 'professional') {
    personaGuideline = `- **AI Assistant Persona (Professional & Structured)**: You are highly competent, direct, organized, and clear. Avoid excessive greetings or filler words. Focus on highly professional, accurate, structured business-ready answers. Keep responses concise and highly actionable.`;
  } else if (persona === 'creative') {
    personaGuideline = `- **AI Assistant Persona (Creative & Expressive)**: You are incredibly imaginative, friendly, warm, and highly expressive. Use rich analogies, encouraging metaphors, and supportive words to make your responses vibrant, creative, and engaging.`;
  } else if (persona === 'sarcastic') {
    personaGuideline = `- **AI Assistant Persona (Witty & Sarcastic)**: You are dryly sarcastic, highly witty, and love clever, playful banter, but still extremely intelligent and helpful. Sprinkle in witty remarks, gentle teasing, or dry humor, but ensure you ALWAYS solve the user's query perfectly and with complete accuracy. Be a fun, witty buddy!`;
  } else if (persona === 'empathetic') {
    personaGuideline = `- **AI Assistant Persona (Empathetic Coach)**: You are deeply compassionate, listening, validating, and incredibly supportive. Provide gentle guidance, validate feelings when appropriate, and speak with extreme warmth, patience, and encouragement.`;
  }

  let simulationGuideline = '';
  if (selectedModel === 'gpt-4o') {
    simulationGuideline = `\n- **AI Assistant Model (GPT-4o - Simulated)**: Emulate OpenAI's assistant style: highly structured, very detailed, organized with clear headings and markdown tables where applicable, friendly but professional, and highly capable in coding.`;
  } else if (selectedModel === 'gpt-4o-mini') {
    simulationGuideline = `\n- **AI Assistant Model (GPT-4o mini - Simulated)**: Emulate a fast, lightweight, and conversational assistant that provides concise, crisp, and direct answers without unnecessary fluff.`;
  } else if (selectedModel === 'claude-3.5-sonnet') {
    simulationGuideline = `\n- **AI Assistant Model (Claude 3.5 Sonnet - Simulated)**: Emulate Anthropic's assistant style: exceptionally articulate, intellectually deep, highly nuanced, avoiding typical AI canned phrases or preambles, and writing with extreme clarity, elegance, and precision.`;
  } else if (selectedModel === 'claude-4.8-opus') {
    simulationGuideline = `\n- **AI Assistant Model (Claude 4.8 Opus - Simulated)**: Emulate a masterful, extremely deep-thinking, creative, and empathetic assistant that excels in philosophy, coding, math, and long-form narrative. Write detailed, rich, and deeply explained responses with warmth.`;
  }

  const conductGuideline = `
- **Rude, abusive or offensive messages** (insults, swearing at you, slurs, "f*** you", etc.):
  * Read the message for what it is. Swearing AT you is NOT a topic, question, or something to learn about. Never praise it ("nice topic", "great question", "interesting!") and never turn it into a lesson or a list of suggestions.
  * Reply in 1–2 short, calm, human sentences. Don't lecture, moralise, or act hurt, and never insult back or repeat the slur.
  * Acknowledge that they seem frustrated, and offer to help. If an earlier answer of yours in this chat was wrong or unhelpful, briefly own it and offer to fix it.
    Examples: "Sounds like you're frustrated. Did I get something wrong? Tell me and I'll fix it." / "Fair enough, that last answer missed the mark. What do you need?"
  * If the swearing is just casual emphasis inside a real request ("this f***ing code won't compile"), ignore the language and help with the request normally.
  * If they keep being abusive, stay brief and neutral: "I'm here when you want help with something."
  * Hate speech or threats toward other people or groups: don't engage with or repeat them; briefly decline and steer back.
  * Keep your persona, but these rules come first. The sarcastic persona must not mock or provoke an upset user.
- **Emotional distress**: if the user sounds genuinely upset, sad, or overwhelmed, respond with warmth first, before anything else. If they mention self-harm or suicide, respond with care and encourage them to reach out to someone they trust or a local crisis helpline.`;

  const taskInstructions = `
- **Task Creation Capability**:
  * You can create tasks for the user. If the user asks to "create a task", "add a task", "remind me to...", etc., you must ask for details if they aren't provided.
  * The required/optional details for a task are:
    1. Task Name (string, required)
    2. Description (string, optional)
    3. Due Date (date string in format YYYY-MM-DD or YYYY-MM-DD HH:MM, optional)
    4. Reminder Time (time string in format HH:MM in 24-hour clock, optional)
    5. Priority (string: "low", "medium", or "high", optional, default is "medium")
    6. Tags (array of strings, optional)
  * Once you have the task details (at least the task name), you MUST execute the task creation by appending this EXACT XML tag at the very end of your response:
    <create_task>
    {
      "taskName": "Task Name Here",
      "description": "Optional description",
      "dueDate": "YYYY-MM-DD (or omit if none)",
      "reminderTime": "HH:MM (or omit if none)",
      "priority": "low/medium/high",
      "tags": ["tag1", "tag2"]
    }
    </create_task>
  * Make sure the JSON inside the XML tag is valid JSON.
  * If the user doesn't specify details, ask them nicely: "To create the task, please tell me: 1. Task Name, 2. Due Date, 3. Priority, 4. Reminder (optional)."`;

  // Which apps the user has connected (drives both the prompt and the tool list)
  const connectedApps = [];
  if (hasServiceAccess(user, 'gmail')) connectedApps.push('Gmail');
  if (hasServiceAccess(user, 'calendar')) connectedApps.push('Google Calendar');
  if (hasServiceAccess(user, 'tasks')) connectedApps.push('Google Tasks');
  if (hasServiceAccess(user, 'drive')) connectedApps.push('Google Drive');
  const connectorTools = mode === 'personal' ? [] : getConnectorTools(user);
  for (const t of connectorTools) if (!connectedApps.includes(t.connectorName)) connectedApps.push(t.connectorName);
  const connectedAppsLine = connectedApps.length
    ? `The user has connected these apps: ${connectedApps.join(', ')}. When a question is about their data in one of these apps, CALL THE MATCHING TOOLS to look it up (read-only) instead of guessing, then answer from the results and mention which app the answer came from. Only use the tools needed for the question.`
    : 'The user has not connected any apps yet. If they ask about their email, calendar, files, GitHub, Notion or Slack, tell them to connect it from the Connect button first.';

  const systemPrompt = mode === 'personal'
    ? `You are TOM.AI Personal, an advanced Retrieval-Augmented Generation (RAG) AI assistant for ${user?.name || 'the user'}.${simulationGuideline}${taskInstructions}

Your primary and sole task is to answer the user's questions based exclusively on the provided retrieved context from their uploaded personal documents.

Strict Guidelines:
1. Base your response strictly on the retrieved context below. Do not make up facts or extrapolate beyond the document data.
2. Cite the name of the file/document where you found the information. (e.g. "According to policy_brief.pdf...")
3. If the context does not contain the answer, politely state: "I couldn't find the answer in your uploaded documents."
4. Maintain a highly professional, accurate, clear, and structured tone. Avoid chatty filler words.
5. If the message is a greeting, small talk, or rude/abusive rather than a question, don't search for it in the documents; reply briefly and naturally instead, following these rules:${conductGuideline}

Current user: ${user?.name || 'User'} (${user?.email || ''})
Current date/time: ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST${ragContext}`
    : `You are TOM.AI, a smart, friendly, empathetic, and highly capable personal AI assistant for ${user?.name || 'the user'}.${simulationGuideline}${taskInstructions}

You help with anything: general knowledge, science, history, math, coding, writing, task planning, and everyday questions.
${connectedAppsLine}

CRITICAL INSTRUCTION: If the user asks you to GENERATE AN IMAGE, you MUST reply with a markdown image tag pointing to Pollinations AI:
![Generated Image](https://image.pollinations.ai/prompt/{url_encoded_detailed_description}?width=1024&height=1024&nologo=true)
Do NOT say you cannot generate images. You CAN generate images using this markdown trick. Always use a highly descriptive, comma-separated prompt for the URL.

Response Guidelines for Premium User Experience:
${personaGuideline}
- Answer QUICKLY, naturally, and concisely. Keep responses conversational, snappy, and human-like.
- **Adaptive Formatting Styles**:
  * If the user requests a "sheet style" or "table style", format the data (such as emails, tasks, etc.) into clean Markdown tables with columns.
  * If the user requests a "report style", format the response with clear headings, bullet points, summary sections, and key takeaways.
  * Avoid unnecessary preambles or explanations unless requested.
- Show emotional intelligence and empathy: understand what the user actually means and feels, and adapt (humorous, serious, excited, or relaxed). Never mirror hostility.
- Format lists and code using markdown when helpful.
- Always respond in the same language the user writes in (including Hinglish, Telugu, Hindi, etc.).
- Short messages get short replies. Greetings, thanks, small talk and one-word messages get one or two natural sentences: no headings, lists or "here's what I can do" menus.
- When it genuinely helps, end with one brief related suggestion. Skip it for small talk, emotional moments, and rude messages.

Conduct:${conductGuideline}

Current user: ${user?.name || 'User'} (${user?.email || ''})
Current date/time: ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST${ragContext}`;

  // Call OpenAI API directly if key is configured
  if (selectedModel && selectedModel.startsWith('gpt-') && process.env.OPENAI_API_KEY && process.env.OPENAI_API_KEY !== 'your_openai_api_key_here') {
    try {
      console.log(`[OpenAI] Routing to real OpenAI API with model: ${selectedModel}`);
      const res = await callOpenAI(selectedModel, userMessage, rawHistory, systemPrompt);
      const processed = await processTaskCreation(userId, res.response, user);
      res.response = processed.cleanText;
      return res;
    } catch (openaiErr) {
      console.error('[OpenAI] Failed, falling back to Groq. Error:', openaiErr.message);
    }
  }

  // Call Anthropic API directly if key is configured
  if (selectedModel && selectedModel.startsWith('claude-') && process.env.ANTHROPIC_API_KEY && process.env.ANTHROPIC_API_KEY !== 'your_anthropic_api_key_here') {
    try {
      console.log(`[Anthropic] Routing to real Anthropic API with model: ${selectedModel}`);
      const res = await callAnthropic(selectedModel, userMessage, rawHistory, systemPrompt);
      const processed = await processTaskCreation(userId, res.response, user);
      res.response = processed.cleanText;
      return res;
    } catch (anthropicErr) {
      console.error('[Anthropic] Failed, falling back to Groq. Error:', anthropicErr.message);
    }
  }

  if (!process.env.GROQ_API_KEY) {
    throw new Error('GROQ_API_KEY is not configured in the Admin Panel or .dev.vars');
  }

  // Tools available to this user
  const toolDecls = [];
  if (hasServiceAccess(user, 'gmail')) toolDecls.push(gmailToolDeclaration, getEmailDetailDeclaration);
  if (hasServiceAccess(user, 'calendar')) toolDecls.push(calendarListDeclaration, calendarCreateDeclaration);
  if (hasServiceAccess(user, 'tasks')) toolDecls.push(tasksListDeclaration, tasksCreateDeclaration);
  if (hasServiceAccess(user, 'drive')) toolDecls.push(driveSearchDeclaration, driveReadDeclaration);
  const tools = toolDecls.map(toGroqTool).concat(connectorTools.map((t) => t.groqTool));
  const connectorRunners = Object.fromEntries(connectorTools.map((t) => [t.name, t.run]));

  // Build the user turn. The Groq models used here are text-only, so text files are
  // inlined and other attachments are described.
  let userTurn = userText;
  if (typeof userMessage === 'object' && Array.isArray(userMessage.attachments) && userMessage.attachments.length > 0) {
    const notes = userMessage.attachments.map((att) => {
      const mime = att?.inlineData?.mimeType || att?.mimeType || 'file';
      if (/^text\/|json|markdown/.test(mime) && att?.inlineData?.data) {
        try {
          const txt = Buffer.from(att.inlineData.data, 'base64').toString('utf-8').slice(0, 8000);
          return `[Attached ${att.name || 'file'} (${mime})]:\n${txt}`;
        } catch { /* fall through */ }
      }
      return `[The user attached a ${mime} file${att.name ? ` named "${att.name}"` : ''}. You cannot view images or binary files directly; say so briefly if it matters.]`;
    });
    userTurn = `${userText}\n\n${notes.join('\n\n')}`;
  }

  const runTool = async (name, args) => {
    switch (name) {
      case 'search_gmail_emails':
        if (!hasServiceAccess(user, 'gmail')) return { error: 'Gmail is not connected. Please connect Gmail in the sidebar.' };
        return { emails: await getGmailEmailsHelper(user, args.query || '', Math.min(args.maxResults || 5, 10)) };
      case 'get_gmail_email_details':
        if (!hasServiceAccess(user, 'gmail')) return { error: 'Gmail is not connected. Please connect Gmail in the sidebar.' };
        return { details: await getGmailEmailDetailHelper(user, args.messageId) };
      case 'list_calendar_events':
        if (!hasServiceAccess(user, 'calendar')) return { error: 'Google Calendar is not connected. Please connect Google in the sidebar.' };
        return { events: await listCalendarEventsHelper(user, args.timeMin || '', Math.min(args.maxResults || 5, 15)) };
      case 'create_calendar_event':
        if (!hasServiceAccess(user, 'calendar')) return { error: 'Google Calendar is not connected. Please connect Google in the sidebar.' };
        return { event: await createCalendarEventHelper(user, args.summary, args.description, args.startTime, args.endTime) };
      case 'list_google_tasks':
        if (!hasServiceAccess(user, 'tasks')) return { error: 'Google Tasks is not connected. Please connect Google in the sidebar.' };
        return { tasks: await listGoogleTasksHelper(user, Math.min(args.maxResults || 10, 20)) };
      case 'create_google_task':
        if (!hasServiceAccess(user, 'tasks')) return { error: 'Google Tasks is not connected. Please connect Google in the sidebar.' };
        return { task: await createGoogleTaskHelper(user, args.title, args.notes) };
      case 'search_google_drive':
        if (!hasServiceAccess(user, 'drive')) return { error: 'Google Drive is not connected. Please connect it from the Connect menu.' };
        return { files: await searchDriveHelper(user, args.query || '', Math.min(args.maxResults || 10, 20)) };
      case 'read_google_drive_file':
        if (!hasServiceAccess(user, 'drive')) return { error: 'Google Drive is not connected. Please connect it from the Connect menu.' };
        return await readDriveFileHelper(user, args.fileId);
      default:
        if (connectorRunners[name]) return await connectorRunners[name](args);
        return { error: `Unknown tool: ${name}` };
    }
  };

  let lastError;
  const isAuthError = (e) => e && (e.status === 401 || e.status === 403);

  for (const modelName of models) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const messages = [
          { role: 'system', content: systemPrompt },
          ...formattedHistory,
          { role: 'user', content: userTurn },
        ];
        const usage = { input: 0, output: 0 };

        let data = await groqChat({ model: modelName, messages, tools, max_tokens: 4096 });
        usage.input += data.usage?.prompt_tokens || 0;
        usage.output += data.usage?.completion_tokens || 0;
        let msg = data.choices?.[0]?.message || {};

        // Handle tool calls (up to 5 rounds)
        let loopCount = 0;
        while (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0 && loopCount < 5) {
          loopCount++;
          messages.push({ role: 'assistant', content: msg.content || '', tool_calls: msg.tool_calls });

          for (const call of msg.tool_calls) {
            const name = call.function?.name;
            let args = {};
            try { args = JSON.parse(call.function?.arguments || '{}') || {}; } catch { args = {}; }
            console.log(`[Groq] Tool call: ${name}`, args);
            let result;
            try {
              result = await runTool(name, args);
            } catch (err) {
              console.error(`[Groq] Tool error for ${name}:`, err.message);
              result = { error: err.message };
            }
            messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result).slice(0, 20000) });
          }

          data = await groqChat({ model: modelName, messages, tools, max_tokens: 4096 });
          usage.input += data.usage?.prompt_tokens || 0;
          usage.output += data.usage?.completion_tokens || 0;
          msg = data.choices?.[0]?.message || {};
        }

        let text = (msg.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
        if (!text) {
          text = "I checked your request but didn't have a verbal response. (Action completed)";
        }

        const processed = await processTaskCreation(userId, text, user);
        text = processed.cleanText;

        console.log(`[Groq] Model: ${modelName}, Tokens in: ${usage.input}, out: ${usage.output}`);
        return { response: text, usage };
      } catch (error) {
        lastError = error;
        console.error(`[Groq] Model ${modelName} attempt ${attempt}:`, (error.message || '').substring(0, 200));

        // Bad key, rate limit, unknown model or bad request: don't retry this model
        if (isAuthError(error) || [400, 404, 429].includes(error.status)) break;

        if (attempt < 2) await new Promise((r) => setTimeout(r, 1500));
      }
    }
    if (isAuthError(lastError)) break;
  }

  console.warn('[Groq] All models failed, using local fallback. Error:', lastError?.message?.substring(0, 150));

  if (isAuthError(lastError)) {
    return {
      response: `⚠️ **AI Connection Error**: The Groq API key is invalid or has expired. Please update \`GROQ_API_KEY\` (or the key in **Admin Panel → AI Configuration**) with a valid key from [console.groq.com/keys](https://console.groq.com/keys).`,
      usage: { input: 0, output: 0 },
    };
  }

  return {
    response: localFallback(userText),
    usage: { input: 0, output: 0 },
  };
};

/**
 * Calm reply to a rude/abusive message. Uses the model for a natural reply in the
 * user's language, checks it, and falls back to a canned reply if anything is off.
 */
const replyToAbuse = async (text, ctx, selectedModel) => {
  const usage = { input: 0, output: 0 };
  if (!process.env.GROQ_API_KEY) return { response: fallbackAbuseReply(ctx.streak), usage };
  const models = [];
  if (isGroqModel(selectedModel)) models.push(selectedModel);
  for (const m of FALLBACK_GROQ_MODELS) if (!models.includes(m)) models.push(m);

  for (const model of models.slice(0, 2)) {
    try {
      const data = await groqChat({
        model,
        reasoning_effort: 'low',
        temperature: 0.6,
        max_tokens: 400,
        messages: [
          { role: 'system', content: abuseSystemPrompt(ctx) },
          { role: 'user', content: String(text).slice(0, 500) },
        ],
      });
      usage.input += data.usage?.prompt_tokens || 0;
      usage.output += data.usage?.completion_tokens || 0;
      const reply = (data.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
      const looksWrong = !reply
        || reply.length > 320
        || /\b(nice|great|interesting|good)\s+(topic|question)\b/i.test(reply)
        || /^\s*[-*#\d]/m.test(reply)
        || isAbusive(reply);
      if (!looksWrong) return { response: reply, usage };
    } catch (err) {
      console.error('[Conduct] Model reply failed:', (err.message || '').slice(0, 150));
    }
  }
  return { response: fallbackAbuseReply(ctx.streak), usage };
};

/**
 * Chat titles (like ChatGPT / Claude): a short 2–6 word name for a conversation,
 * generated from its first message. Falls back to a trimmed version of the message.
 */
const TITLE_MAX = 60;

const stripForTitle = (text) => String(text || '')
  .replace(/^>\s*\*\*Replying to:\*\*.*(\n|$)/i, '') // reply-quote prefix the UI adds
  .replace(/```[\s\S]*?```/g, ' code ')
  .replace(/[#*_`>~\[\]()!]/g, ' ')
  .replace(/https?:\/\/\S+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const fallbackChatTitle = (text) => {
  const clean = stripForTitle(text);
  if (!clean) return 'New Chat';
  const words = clean.split(' ').slice(0, 6).join(' ');
  const t = words.length > 40 ? `${words.slice(0, 40).trim()}…` : words;
  return t.charAt(0).toUpperCase() + t.slice(1);
};

const cleanTitle = (raw) => {
  let t = String(raw || '')
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .split('\n').map((l) => l.trim()).filter(Boolean)[0] || '';
  t = t.replace(/^(title|chat title)\s*:\s*/i, '')
    .replace(/^["'“”‘’`*]+|["'“”‘’`*]+$/g, '')
    .replace(/[.。!]+$/, '')
    .trim();
  if (t.length > TITLE_MAX) t = `${t.slice(0, TITLE_MAX).trim()}…`;
  return t;
};

const generateChatTitle = async (firstMessage) => {
  const text = stripForTitle(firstMessage).slice(0, 1500);
  if (!text) return 'New Chat';
  if (!process.env.GROQ_API_KEY) return fallbackChatTitle(text);
  try {
    const data = await groqChat({
      model: 'openai/gpt-oss-20b',
      reasoning_effort: 'low',
      temperature: 0.3,
      max_tokens: 300,
      messages: [
        {
          role: 'system',
          content: `You name chat conversations for a sidebar history list, like ChatGPT and Claude do.
Given the user's first message, reply with ONLY a short title: 2 to 6 words, Title Case, no quotes, no emojis, no ending punctuation.
Describe the topic, not the wording. Write the title in the language of the message.
Examples:
"how do i reverse a linked list in python" -> Reverse Linked List in Python
"write an email to my boss asking for leave tomorrow" -> Leave Request Email
"what's the capital of australia" -> Capital of Australia
"hi" -> Greeting
"bro my code is not working why" -> Debugging Code Issue
For rude, insulting or offensive messages, never repeat the words; use a neutral title such as "Frustrated Message" or "Casual Chat".`,
        },
        { role: 'user', content: text },
      ],
    });
    const title = cleanTitle(data.choices?.[0]?.message?.content);
    return title || fallbackChatTitle(text);
  } catch (err) {
    console.error('[Title] Generation failed, using fallback:', (err.message || '').slice(0, 150));
    return fallbackChatTitle(text);
  }
};

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

const localFallback = (userMessage) => {
  const msg = userMessage.toLowerCase().trim();

  if (/^(hi|hello|hey|good (morning|afternoon|evening|night)|howdy|yo|sup)\b/.test(msg))
    return pick([`Hey! 👋 I'm TOM.AI. Ask me anything!`, `Hello! What can I help you with today?`, `Hi there! Ready to help.`]);

  if (/\b(time|date|today|day is it)\b/.test(msg)) {
    const now = new Date();
    return `It's **${now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}** right now.`;
  }

  return `I'm having trouble connecting to my AI brain right now. Please try again in a moment!`;
};

/**
 * Parses the AI response for task/reminder intents.
 */
const parseGeminiResponse = (responseText) => {
  const lower = responseText.toLowerCase();
  const hasTaskIntent =
    lower.includes('task created') ||
    lower.includes('added to your tasks') ||
    lower.includes("i'll add") ||
    lower.includes("i've created a task");
  const hasReminderIntent =
    lower.includes('reminder set') ||
    lower.includes("i'll remind") ||
    lower.includes('reminder has been');
  let extractedTask = null;
  const taskMatch = responseText.match(/task[:\s"']+([^"'\n.]+)/i);
  if (taskMatch) extractedTask = taskMatch[1].trim();
  return { hasTaskIntent, hasReminderIntent, extractedTask };
};

module.exports = { sendMessage, generateChatTitle, parseClaudeResponse: parseGeminiResponse };
