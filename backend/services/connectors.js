/**
 * connectors.js — third-party app connectors (GitHub, Notion, Slack)
 *
 * Each connector:
 *   - has an OAuth config (the user approves access on the provider's own consent page)
 *   - stores its token under user.connectors[<id>]
 *   - exposes READ-ONLY tools the AI can call to answer questions about the user's data
 *     (GitHub edits live in githubEditService.js and need the user's approval)
 *
 * Env vars (only connectors with both values set are offered to users):
 *   GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET   (optional GITHUB_SCOPES, default "read:user read:org";
 *                                              editing needs "repo", e.g. "repo read:user read:org")
 *   NOTION_CLIENT_ID / NOTION_CLIENT_SECRET
 *   SLACK_CLIENT_ID  / SLACK_CLIENT_SECRET
 */

const NOTION_VERSION = '2022-06-28';
const MAX_TEXT = 12000;

const clip = (s, n = MAX_TEXT) => {
  const str = String(s ?? '');
  return str.length > n ? `${str.slice(0, n)}\n…[truncated]` : str;
};

const httpJson = async (url, { method = 'GET', headers = {}, body, form } = {}) => {
  const opts = { method, headers: { Accept: 'application/json', 'User-Agent': 'TOM.AI', ...headers } };
  if (form) {
    opts.headers['Content-Type'] = 'application/x-www-form-urlencoded';
    opts.body = new URLSearchParams(form).toString();
  } else if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  if (!res.ok) {
    const msg = data?.message || data?.error_description || data?.error || text.slice(0, 200);
    const err = new Error(`${res.status} ${msg}`);
    err.status = res.status;
    throw err;
  }
  return data;
};

// ---------------------------------------------------------------------------
// GitHub
// ---------------------------------------------------------------------------
const gh = (token, path, params, { method, body } = {}) => {
  const qs = params ? `?${new URLSearchParams(params).toString()}` : '';
  return httpJson(`https://api.github.com${path}${qs}`, {
    method,
    body,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
  });
};

const github = {
  id: 'github',
  name: 'GitHub',
  envPrefix: 'GITHUB',
  authUrl({ clientId, redirectUri, state }) {
    const scope = process.env.GITHUB_SCOPES || 'read:user read:org';
    return `https://github.com/login/oauth/authorize?${new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, scope, state, allow_signup: 'false' })}`;
  },
  async exchange({ code, clientId, clientSecret, redirectUri }) {
    const data = await httpJson('https://github.com/login/oauth/access_token', {
      method: 'POST',
      form: { client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri },
    });
    if (!data.access_token) throw new Error(data.error_description || data.error || 'GitHub did not return a token');
    const me = await gh(data.access_token, '/user');
    return { accessToken: data.access_token, scopes: data.scope || '', account: me.login, accountName: me.name || me.login };
  },
  tools: [
    {
      name: 'github_list_my_repos',
      description: "List the connected user's GitHub repositories (most recently updated first).",
      parameters: { type: 'object', properties: { limit: { type: 'integer', description: 'Max repos (default 10, max 30).' } }, required: [] },
      async run(conn, args) {
        const repos = await gh(conn.accessToken, '/user/repos', { sort: 'updated', per_page: String(Math.min(args.limit || 10, 30)) });
        return { repos: repos.map((r) => ({ full_name: r.full_name, private: r.private, description: r.description, language: r.language, stars: r.stargazers_count, open_issues: r.open_issues_count, updated_at: r.updated_at, url: r.html_url })) };
      },
    },
    {
      name: 'github_search_issues',
      description: 'Search GitHub issues and pull requests. Use GitHub search syntax, e.g. "is:open is:pr author:@me", "repo:owner/name bug".',
      parameters: { type: 'object', properties: { query: { type: 'string', description: 'GitHub search query.' }, limit: { type: 'integer', description: 'Max results (default 10, max 20).' } }, required: ['query'] },
      async run(conn, args) {
        const q = String(args.query || '').replace(/@me\b/g, conn.account || '@me');
        const data = await gh(conn.accessToken, '/search/issues', { q, per_page: String(Math.min(args.limit || 10, 20)) });
        return { total: data.total_count, items: (data.items || []).map((i) => ({ title: i.title, number: i.number, state: i.state, is_pr: !!i.pull_request, repo: (i.repository_url || '').split('/repos/')[1], author: i.user?.login, updated_at: i.updated_at, url: i.html_url, body: clip(i.body, 500) })) };
      },
    },
    {
      name: 'github_read_file',
      description: 'Read a file (or list a folder) from a GitHub repository the user can access. Long files come in parts: continue with startLine = nextLine.',
      parameters: { type: 'object', properties: { repo: { type: 'string', description: 'owner/name' }, path: { type: 'string', description: 'File or folder path; empty for repo root (README is a good start).' }, ref: { type: 'string', description: 'Branch or commit (optional).' }, startLine: { type: 'integer', description: 'First line to read, for long files (default 1).' } }, required: ['repo'] },
      async run(conn, args) {
        const path = String(args.path || '').replace(/^\/+/, '');
        const data = await gh(conn.accessToken, `/repos/${args.repo}/contents/${encodeURI(path)}`, args.ref ? { ref: args.ref } : undefined);
        if (Array.isArray(data)) return { folder: path || '/', entries: data.map((e) => ({ name: e.name, type: e.type, path: e.path })) };
        if (data.encoding === 'base64' && data.content) {
          const lines = Buffer.from(data.content, 'base64').toString('utf-8').split('\n');
          const first = Math.max(1, Math.floor(Number(args.startLine)) || 1);
          let next = first - 1;
          for (let size = 0; next < lines.length; next++) {
            size += lines[next].length + 1;
            if (size > MAX_TEXT && next >= first) break;
          }
          return {
            path: data.path,
            size: data.size,
            totalLines: lines.length,
            startLine: first,
            ...(next < lines.length ? { nextLine: next + 1 } : {}),
            content: clip(lines.slice(first - 1, next).join('\n')),
          };
        }
        return { path: data.path, note: 'File is too large or not text.', url: data.html_url };
      },
    },
  ],
};

// ---------------------------------------------------------------------------
// Notion
// ---------------------------------------------------------------------------
const notionApi = (token, path, { method = 'GET', body } = {}) =>
  httpJson(`https://api.notion.com/v1${path}`, {
    method,
    body,
    headers: { Authorization: `Bearer ${token}`, 'Notion-Version': NOTION_VERSION },
  });

const notionTitle = (obj) => {
  const props = obj.properties || {};
  for (const p of Object.values(props)) {
    if (p?.type === 'title') return (p.title || []).map((t) => t.plain_text).join('');
  }
  if (Array.isArray(obj.title)) return obj.title.map((t) => t.plain_text).join('');
  return 'Untitled';
};

const blockText = (b) => {
  const v = b[b.type];
  const rich = v?.rich_text || v?.text || [];
  const txt = Array.isArray(rich) ? rich.map((t) => t.plain_text).join('') : '';
  const prefix = { heading_1: '# ', heading_2: '## ', heading_3: '### ', bulleted_list_item: '- ', numbered_list_item: '1. ', to_do: v?.checked ? '[x] ' : '[ ] ', quote: '> ' }[b.type] || '';
  if (b.type === 'child_page') return `[Sub-page: ${v?.title}]`;
  if (b.type === 'code') return `\`\`\`\n${txt}\n\`\`\``;
  return txt ? prefix + txt : '';
};

const notion = {
  id: 'notion',
  name: 'Notion',
  envPrefix: 'NOTION',
  authUrl({ clientId, redirectUri, state }) {
    return `https://api.notion.com/v1/oauth/authorize?${new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', owner: 'user', state })}`;
  },
  async exchange({ code, clientId, clientSecret, redirectUri }) {
    const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const data = await httpJson('https://api.notion.com/v1/oauth/token', {
      method: 'POST',
      headers: { Authorization: `Basic ${basic}` },
      body: { grant_type: 'authorization_code', code, redirect_uri: redirectUri },
    });
    if (!data.access_token) throw new Error('Notion did not return a token');
    return { accessToken: data.access_token, account: data.workspace_name || 'Notion', accountName: data.workspace_name || 'Notion workspace', workspaceId: data.workspace_id };
  },
  tools: [
    {
      name: 'notion_search',
      description: 'Search the Notion pages and databases the user shared with TOM.AI. Empty query lists recent pages.',
      parameters: { type: 'object', properties: { query: { type: 'string', description: 'Search text.' }, limit: { type: 'integer', description: 'Max results (default 10).' } }, required: [] },
      async run(conn, args) {
        const data = await notionApi(conn.accessToken, '/search', { method: 'POST', body: { query: args.query || '', page_size: Math.min(args.limit || 10, 25), sort: { direction: 'descending', timestamp: 'last_edited_time' } } });
        return { results: (data.results || []).map((r) => ({ id: r.id, type: r.object, title: notionTitle(r), last_edited: r.last_edited_time, url: r.url })) };
      },
    },
    {
      name: 'notion_read_page',
      description: 'Read the text content of a Notion page by its id (get ids from notion_search).',
      parameters: { type: 'object', properties: { pageId: { type: 'string', description: 'Notion page id.' } }, required: ['pageId'] },
      async run(conn, args) {
        const page = await notionApi(conn.accessToken, `/pages/${args.pageId}`);
        const lines = [];
        let cursor;
        for (let i = 0; i < 3; i++) {
          const qs = new URLSearchParams({ page_size: '100', ...(cursor ? { start_cursor: cursor } : {}) });
          const data = await notionApi(conn.accessToken, `/blocks/${args.pageId}/children?${qs}`);
          for (const b of data.results || []) {
            const t = blockText(b);
            if (t) lines.push(t);
          }
          if (!data.has_more) break;
          cursor = data.next_cursor;
        }
        return { title: notionTitle(page), url: page.url, content: clip(lines.join('\n')) };
      },
    },
  ],
};

// ---------------------------------------------------------------------------
// Slack (user token, read-only scopes)
// ---------------------------------------------------------------------------
const SLACK_USER_SCOPES = 'search:read,channels:read,channels:history,groups:read,groups:history,users:read';

const slackApi = async (token, method, params = {}) => {
  const data = await httpJson(`https://slack.com/api/${method}?${new URLSearchParams(params)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (data.ok === false) throw new Error(`Slack: ${data.error}`);
  return data;
};

const slack = {
  id: 'slack',
  name: 'Slack',
  envPrefix: 'SLACK',
  authUrl({ clientId, redirectUri, state }) {
    return `https://slack.com/oauth/v2/authorize?${new URLSearchParams({ client_id: clientId, user_scope: SLACK_USER_SCOPES, redirect_uri: redirectUri, state })}`;
  },
  async exchange({ code, clientId, clientSecret, redirectUri }) {
    const data = await httpJson('https://slack.com/api/oauth.v2.access', {
      method: 'POST',
      form: { client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri },
    });
    if (!data.ok) throw new Error(`Slack: ${data.error}`);
    const token = data.authed_user?.access_token;
    if (!token) throw new Error('Slack did not return a user token');
    return { accessToken: token, scopes: data.authed_user?.scope || '', account: data.team?.name || 'Slack', accountName: data.team?.name || 'Slack workspace', teamId: data.team?.id };
  },
  tools: [
    {
      name: 'slack_search_messages',
      description: 'Search Slack messages the user can see. Supports Slack search modifiers like "in:#general", "from:@name", "after:2026-01-01".',
      parameters: { type: 'object', properties: { query: { type: 'string', description: 'Search text.' }, limit: { type: 'integer', description: 'Max results (default 10, max 20).' } }, required: ['query'] },
      async run(conn, args) {
        const data = await slackApi(conn.accessToken, 'search.messages', { query: args.query, count: String(Math.min(args.limit || 10, 20)), sort: 'timestamp' });
        return { total: data.messages?.total, messages: (data.messages?.matches || []).map((m) => ({ channel: m.channel?.name, user: m.username || m.user, text: clip(m.text, 600), ts: new Date(Number(m.ts) * 1000).toISOString(), permalink: m.permalink })) };
      },
    },
    {
      name: 'slack_list_channels',
      description: 'List Slack channels the user is a member of.',
      parameters: { type: 'object', properties: {}, required: [] },
      async run(conn) {
        const data = await slackApi(conn.accessToken, 'users.conversations', { types: 'public_channel,private_channel', exclude_archived: 'true', limit: '100' });
        return { channels: (data.channels || []).map((c) => ({ id: c.id, name: c.name, private: c.is_private })) };
      },
    },
    {
      name: 'slack_read_channel',
      description: 'Read recent messages from a Slack channel (use slack_list_channels to find the id).',
      parameters: { type: 'object', properties: { channelId: { type: 'string', description: 'Channel id, e.g. C0123ABC.' }, limit: { type: 'integer', description: 'Messages to fetch (default 20, max 50).' } }, required: ['channelId'] },
      async run(conn, args) {
        const data = await slackApi(conn.accessToken, 'conversations.history', { channel: args.channelId, limit: String(Math.min(args.limit || 20, 50)) });
        return { messages: (data.messages || []).map((m) => ({ user: m.user || m.username, text: clip(m.text, 600), ts: new Date(Number(m.ts) * 1000).toISOString() })) };
      },
    },
  ],
};

// ---------------------------------------------------------------------------
// Registry helpers
// ---------------------------------------------------------------------------
const CONNECTORS = { github, notion, slack };

const getCredentials = (connector) => ({
  clientId: process.env[`${connector.envPrefix}_CLIENT_ID`],
  clientSecret: process.env[`${connector.envPrefix}_CLIENT_SECRET`],
});

const isConfigured = (connector) => {
  const { clientId, clientSecret } = getCredentials(connector);
  return !!(clientId && clientSecret);
};

/** Tools (OpenAI/Groq format + runner) for every connector the user has connected. */
const getConnectorTools = (user) => {
  const out = [];
  const conns = user?.connectors || {};
  for (const connector of Object.values(CONNECTORS)) {
    const conn = conns[connector.id];
    if (!conn?.accessToken) continue;
    for (const tool of connector.tools) {
      out.push({
        name: tool.name,
        connectorName: connector.name,
        groqTool: { type: 'function', function: { name: tool.name, description: `[${connector.name}] ${tool.description}`, parameters: tool.parameters } },
        run: (args) => tool.run(conn, args || {}),
      });
    }
  }
  return out;
};

module.exports = { CONNECTORS, getCredentials, isConfigured, getConnectorTools, githubApi: gh };
