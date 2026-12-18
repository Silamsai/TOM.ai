/**
 * githubEditService.js — code changes on GitHub, proposed by the AI and approved by the user.
 *
 * The AI can only call prepareChange, which reads files and builds a diff; it writes nothing.
 * createPullRequest is called only by POST /api/github/changes/:id/approve, i.e. the user's
 * click. It commits to a new branch and opens a pull request; it never touches existing branches.
 */
const { githubApi } = require('./connectors');
const { applyEdits, unifiedDiff } = require('../utils/textEdits');
const GithubChange = require('../models/GithubChange');

const MAX_FILES = 10;
const MAX_FILE_CHARS = 300000;
const MAX_TOTAL_CHARS = 600000;
const CREATING_TIMEOUT_MS = 2 * 60 * 1000;

const userError = (message, status = 400) => Object.assign(new Error(message), { status, userFacing: true });

const scopesAllowEditing = (scopes) => /(^|[\s,])(repo|public_repo)(?=$|[\s,])/.test(String(scopes || ''));

const canEditGithub = (user) => {
  const conn = user?.connectors?.github;
  return !!(conn?.accessToken && scopesAllowEditing(conn.scopes));
};

const encodePath = (path) => path.split('/').map(encodeURIComponent).join('/');

// ---------------------------------------------------------------------------
// Tool definition (Groq format)
// ---------------------------------------------------------------------------
const proposeChangeTool = {
  type: 'function',
  function: {
    name: 'github_propose_changes',
    description: '[GitHub] Prepare file changes in a repository and show them to the user as a diff card. This does NOT change GitHub: a pull request is opened only if the user approves the card. Read each file with github_read_file before editing it.',
    parameters: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'owner/name' },
        title: { type: 'string', description: 'Short pull request title, e.g. "Fix crash when the list is empty".' },
        description: { type: 'string', description: 'What changed and why, in a few sentences.' },
        baseBranch: { type: 'string', description: 'Branch to change. Omit for the default branch.' },
        files: {
          type: 'array',
          description: `All files of this change (max ${MAX_FILES}).`,
          items: {
            type: 'object',
            properties: {
              path: { type: 'string', description: 'File path in the repository.' },
              action: { type: 'string', enum: ['edit', 'create', 'delete'] },
              edits: {
                type: 'array',
                description: 'For action "edit": replacements in the current file.',
                items: {
                  type: 'object',
                  properties: {
                    find: { type: 'string', description: 'Exact current text, with enough lines to appear only once in the file.' },
                    replace: { type: 'string', description: 'Text to put in its place.' },
                  },
                  required: ['find', 'replace'],
                },
              },
              content: { type: 'string', description: 'For action "create": the full file.' },
            },
            required: ['path', 'action'],
          },
        },
        replaceChangeId: { type: 'string', description: 'Only when revising a pending change from this chat: the id of the change this one replaces. Include all of its files again, not just the new edits.' },
      },
      required: ['repo', 'title', 'files'],
    },
  },
};

// ---------------------------------------------------------------------------
// Preparing a change (safe for the AI to call: GitHub is only read)
// ---------------------------------------------------------------------------
const cleanTitle = (title) => {
  const text = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!text) throw userError('The pull request needs a title.');
  return text;
};
const cleanDescription = (text) => String(text || '').replace(/\r\n?/g, '\n').trim().slice(0, 10000);

const checkPath = (value) => {
  const path = String(value || '').replace(/^\/+/, '');
  const parts = path.split('/');
  if (!path || /[\0\r\n\\]/.test(path) || parts.some((p) => !p || p === '.' || p === '..' || p.toLowerCase() === '.git')) {
    throw userError(`"${path.slice(0, 200)}" is not a valid file path.`);
  }
  if (/^\.github\/workflows\//i.test(path)) {
    throw userError('Changing GitHub Actions workflows is not supported, because they can run code with access to repository secrets.');
  }
  return path;
};

const readTextFile = async (token, repo, path, ref) => {
  const data = await githubApi(token, `/repos/${repo}/contents/${encodePath(path)}`, { ref });
  if (Array.isArray(data) || data.type !== 'file') throw userError(`${path} is not a regular file.`);
  if (data.encoding !== 'base64') throw userError(`${path} is too large to edit here.`);
  const bytes = Buffer.from(data.content || '', 'base64');
  const text = bytes.toString('utf-8');
  if (text.includes('\0') || !Buffer.from(text, 'utf-8').equals(bytes)) throw userError(`${path} is not a text file.`);
  return { text, sha: data.sha };
};

const ifMissing = (value) => (err) => {
  if (err.status === 404) return value;
  throw err;
};

const prepareFile = async (token, repo, ref, file) => {
  const path = checkPath(file.path);
  const { action } = file;
  if (!['edit', 'create', 'delete'].includes(action)) throw userError(`${path}: action must be edit, create or delete.`);

  if (action === 'create') {
    const existing = await githubApi(token, `/repos/${repo}/contents/${encodePath(path)}`, { ref }).catch(ifMissing(null));
    if (existing) throw userError(`${path} already exists. Use action "edit".`);
    const content = String(file.content ?? '');
    if (!content) throw userError(`${path}: "content" is empty.`);
    return { path, action, baseSha: null, content, ...unifiedDiff(null, content) };
  }

  const current = await readTextFile(token, repo, path, ref).catch(ifMissing(null));
  if (!current) throw userError(`${path} does not exist on ${ref}.`);
  if (action === 'delete') {
    return { path, action, baseSha: current.sha, content: null, ...unifiedDiff(current.text, null) };
  }

  if (!Array.isArray(file.edits) || !file.edits.length) throw userError(`${path}: "edits" is empty.`);
  let content;
  try {
    content = applyEdits(current.text, file.edits);
  } catch (err) {
    throw userError(`${path}: ${err.message}`);
  }
  if (content === current.text) throw userError(`${path}: the edits change nothing.`);
  return { path, action, baseSha: current.sha, content, ...unifiedDiff(current.text, content) };
};

const prepareChange = async (user, args) => {
  const token = user.connectors.github.accessToken;
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(String(args.repo || '')) || /\/\.{1,2}$/.test(args.repo)) {
    throw userError('"repo" must look like owner/name.');
  }
  const requested = Array.isArray(args.files) ? args.files : [];
  if (!requested.length) throw userError('No files to change.');
  if (requested.length > MAX_FILES) throw userError(`A change can have at most ${MAX_FILES} files.`);
  const title = cleanTitle(args.title);

  const info = await githubApi(token, `/repos/${args.repo}`);
  if (info.archived) throw userError(`${info.full_name} is archived, so it can't be changed.`);
  if (!info.permissions?.push) throw userError(`The user does not have write access to ${info.full_name}.`);
  const baseBranch = String(args.baseBranch || info.default_branch);

  const files = await Promise.all(requested.map((f) => prepareFile(token, info.full_name, baseBranch, f || {})));
  if (new Set(files.map((f) => f.path)).size !== files.length) throw userError('The same file is listed twice. Combine its edits.');
  const sizes = files.map((f) => (f.content || '').length);
  if (sizes.some((n) => n > MAX_FILE_CHARS) || sizes.reduce((a, b) => a + b, 0) > MAX_TOTAL_CHARS) {
    throw userError('This change is too large.');
  }
  return { repo: info.full_name, baseBranch, title, description: cleanDescription(args.description), files };
};

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------
const isStuck = (c) => c.status === 'creating' && Date.now() - new Date(c.startedAt || 0).getTime() > CREATING_TIMEOUT_MS;

/** What the browser gets to see. */
const publicChange = (c) => ({
  id: String(c._id),
  messageId: c.messageId,
  repo: c.repo,
  baseBranch: c.baseBranch,
  title: c.title,
  description: c.description || '',
  files: (c.files || []).map(({ path, action, diff, additions, deletions }) => ({ path, action, diff, additions, deletions })),
  status: isStuck(c) ? 'pending' : c.status,
  error: isStuck(c) ? 'The last attempt did not finish. You can safely try again.' : (c.error || null),
  prNumber: c.prNumber || null,
  prUrl: c.prUrl || null,
});

/** Saves the changes made during one chat reply. Returns them plus the ids of changes they replace. */
const saveChanges = async (userId, conversationId, messageId, prepared = []) => {
  const changes = [];
  const replacedIds = [];
  for (const { replaceChangeId, ...fields } of prepared) {
    if (replaceChangeId && conversationId) {
      const old = await GithubChange.transition(
        { _id: String(replaceChangeId), userId, conversationId, status: 'pending' },
        { status: 'replaced' }
      );
      if (old) replacedIds.push(String(old._id));
    }
    changes.push(publicChange(await GithubChange.create({ ...fields, userId, conversationId, messageId })));
  }
  return { changes, replacedIds };
};

// ---------------------------------------------------------------------------
// User actions on a change
// ---------------------------------------------------------------------------
const changePending = async (userId, changeId, fields) => {
  const change = await GithubChange.transition(
    {
      _id: String(changeId),
      userId: String(userId),
      $or: [{ status: 'pending' }, { status: 'creating', startedAt: { $lt: new Date(Date.now() - CREATING_TIMEOUT_MS) } }],
    },
    fields
  );
  if (!change) throw userError('This change was already approved, cancelled or replaced. Refresh the page to see its status.', 409);
  return change;
};

const updateChange = async (userId, changeId, { title, description }) =>
  publicChange(await changePending(userId, changeId, {
    title: cleanTitle(title), description: cleanDescription(description), status: 'pending', error: null,
  }));

const cancelChange = async (userId, changeId) =>
  publicChange(await changePending(userId, changeId, { status: 'cancelled' }));

/** Finds a path in a commit's tree: { sha, mode, type } or null. Keeps file modes exact. */
const treeReader = (token, repo, rootSha) => {
  const cache = new Map();
  const list = (sha) => {
    if (!cache.has(sha)) cache.set(sha, githubApi(token, `/repos/${repo}/git/trees/${sha}`));
    return cache.get(sha);
  };
  return async (path) => {
    let entry = { sha: rootSha, type: 'tree' };
    for (const part of path.split('/')) {
      if (entry.type !== 'tree') return null;
      entry = (await list(entry.sha)).tree.find((e) => e.path === part);
      if (!entry) return null;
    }
    return entry;
  };
};

/** Commits the reviewed files to a new branch. The branch appears only in the last step. */
const commitToNewBranch = async (token, change, branch) => {
  const { repo } = change;
  const post = (path, body) => githubApi(token, `/repos/${repo}/git/${path}`, undefined, { method: 'POST', body });

  const base = await githubApi(token, `/repos/${repo}/git/ref/heads/${encodePath(change.baseBranch)}`);
  const parent = await githubApi(token, `/repos/${repo}/git/commits/${base.object.sha}`);
  const find = treeReader(token, repo, parent.tree.sha);

  const tree = [];
  for (const file of change.files) {
    const entry = await find(file.path);
    if ((entry?.sha || null) !== file.baseSha) {
      throw userError(`${file.path} changed on GitHub after this was prepared. Ask tom.ai to make the change again.`, 409);
    }
    if (entry && !/^100/.test(entry.mode)) throw userError(`${file.path} is a link, not a regular file.`);
    const item = { path: file.path, mode: entry?.mode || '100644', type: 'blob' };
    tree.push(file.action === 'delete' ? { ...item, sha: null } : { ...item, content: file.content });
  }

  const newTree = await post('trees', { base_tree: parent.tree.sha, tree });
  const message = change.description ? `${change.title}\n\n${change.description}` : change.title;
  const commit = await post('commits', { message, tree: newTree.sha, parents: [base.object.sha] });
  await post('refs', { ref: `refs/heads/${branch}`, sha: commit.sha });
};

const explain = (err) => {
  if (err.userFacing) return err.message;
  if (err.status === 401) return 'GitHub access expired. Open Connect and reconnect GitHub.';
  if (err.status === 403 || err.status === 404) return `GitHub refused this (${err.message}). Check that you can write to this repository, or reconnect GitHub.`;
  return `GitHub did not complete this: ${err.message}. You can safely try again.`;
};

/**
 * Opens a pull request with exactly the files the user reviewed.
 * The branch name comes from the change id and each step first checks whether it was already
 * done, so retrying after any failure continues instead of creating a second pull request.
 */
const createPullRequest = async (user, changeId, { title, description }) => {
  if (!canEditGithub(user)) {
    throw userError('tom.ai does not have permission to edit on GitHub yet. Open Connect and choose "Allow edits" for GitHub.', 403);
  }
  const change = await changePending(user._id, changeId, {
    title: cleanTitle(title), description: cleanDescription(description), status: 'creating', startedAt: new Date(), error: null,
  });
  const finish = (fields) =>
    GithubChange.transition({ _id: String(changeId), userId: String(user._id), status: 'creating' }, fields);

  let pr;
  try {
    const token = user.connectors.github.accessToken;
    const { repo } = change;
    const branch = `tom-ai/${change._id}`;
    [pr] = await githubApi(token, `/repos/${repo}/pulls`, { head: `${repo.split('/')[0]}:${branch}`, state: 'all' });
    if (!pr) {
      const existing = await githubApi(token, `/repos/${repo}/git/ref/heads/${branch}`).catch(ifMissing(null));
      if (!existing) await commitToNewBranch(token, change, branch);
      pr = await githubApi(token, `/repos/${repo}/pulls`, undefined, {
        method: 'POST',
        body: { title: change.title, body: change.description, head: branch, base: change.baseBranch },
      });
    }
  } catch (err) {
    console.error('[GitHub] Pull request failed:', err.message);
    const message = explain(err);
    await finish({ status: 'pending', error: message });
    throw userError(message, err.userFacing ? err.status : 502);
  }

  const result = { status: 'created', prNumber: pr.number, prUrl: pr.html_url };
  try {
    await finish(result);
  } catch (err) {
    // The pull request exists; a failed status update must not look like a failure
    console.error('[GitHub] Pull request created, but could not update the change:', err.message);
  }
  return publicChange({ ...change, ...result });
};

module.exports = {
  scopesAllowEditing, canEditGithub, proposeChangeTool, prepareChange,
  publicChange, saveChanges, updateChange, cancelChange, createPullRequest,
};
