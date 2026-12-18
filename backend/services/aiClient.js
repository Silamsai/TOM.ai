/**
 * aiClient.js — shared AI helpers
 *
 *  - Chat:       Groq (OpenAI-compatible API)   → GROQ_API_KEY
 *  - Embeddings: Cloudflare Workers AI binding  → [ai] binding = "AI" in wrangler.toml
 *                (falls back to the Cloudflare REST API when CLOUDFLARE_ACCOUNT_ID +
 *                 CLOUDFLARE_API_TOKEN are set and no binding is available, e.g. in Node scripts)
 */
const { getActiveEnv } = require('../config/dbCompat');

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-120b';
const FALLBACK_GROQ_MODELS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'];

const EMBEDDING_MODEL = '@cf/baai/bge-base-en-v1.5'; // 768 dimensions
const EMBEDDING_DIMENSIONS = 768;

const getGroqKey = () => {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error('GROQ_API_KEY is not configured in the Admin Panel or .dev.vars');
  return key;
};

const isGroqModel = (model) => !!model
  && (FALLBACK_GROQ_MODELS.includes(model) || /^(openai\/gpt-oss|qwen\/|meta-llama\/|llama-|moonshotai\/|deepseek)/.test(model));

/**
 * Calls Groq chat completions. Returns the raw JSON response.
 * @param {{ model?: string, messages: any[], tools?: any[], max_tokens?: number, temperature?: number }} opts
 */
const groqChat = async ({ model, messages, tools, max_tokens = 2048, temperature = 0.7, reasoning_effort }) => {
  const body = {
    model: model || DEFAULT_GROQ_MODEL,
    messages,
    max_tokens,
    temperature,
  };
  if (reasoning_effort && /^openai\/gpt-oss/.test(body.model)) body.reasoning_effort = reasoning_effort;
  if (tools && tools.length) {
    body.tools = tools;
    body.tool_choice = 'auto';
  }

  const res = await fetch(GROQ_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${getGroqKey()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = null; }

  if (!res.ok) {
    const err = new Error(`Groq API error ${res.status}: ${data?.error?.message || text.slice(0, 300)}`);
    err.status = res.status;
    err.code = data?.error?.code;
    throw err;
  }
  return data;
};

/** One-shot text completion helper. */
const groqComplete = async (prompt, { model, system, max_tokens = 512, temperature = 0.7 } = {}) => {
  const messages = [];
  if (system) messages.push({ role: 'system', content: system });
  messages.push({ role: 'user', content: prompt });
  const data = await groqChat({ model, messages, max_tokens, temperature, reasoning_effort: 'low' });
  return (data.choices?.[0]?.message?.content || '').trim();
};

// ---------------------------------------------------------------------------
// Embeddings (Workers AI)
// ---------------------------------------------------------------------------
const runWorkersAI = async (input) => {
  const env = getActiveEnv() || {};
  if (env.AI && typeof env.AI.run === 'function') {
    return env.AI.run(EMBEDDING_MODEL, input);
  }

  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!accountId || !token) {
    throw new Error('Workers AI is not available: add `[ai] binding = "AI"` to wrangler.toml (or set CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN).');
  }
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${EMBEDDING_MODEL}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const json = await res.json();
  if (!res.ok || json.success === false) {
    throw new Error(`Workers AI error ${res.status}: ${JSON.stringify(json.errors || json).slice(0, 300)}`);
  }
  return json.result;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Embeds one string or an array of strings. Returns number[] or number[][] accordingly.
 */
const embed = async (textOrTexts, retries = 2) => {
  const isArray = Array.isArray(textOrTexts);
  // bge-base has a 512-token window; ~2000 chars keeps us inside it for normal text
  const texts = (isArray ? textOrTexts : [textOrTexts]).map((t) => String(t || ' ').slice(0, 2000));

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const out = await runWorkersAI({ text: texts });
      const vectors = out?.data;
      if (!Array.isArray(vectors) || vectors.length !== texts.length) {
        throw new Error('Unexpected embedding response shape');
      }
      return isArray ? vectors : vectors[0];
    } catch (err) {
      if (attempt < retries && /429|rate|capacity|timeout/i.test(err.message || '')) {
        await sleep(2000 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
};

module.exports = {
  getGroqKey,
  groqChat,
  groqComplete,
  embed,
  isGroqModel,
  DEFAULT_GROQ_MODEL,
  FALLBACK_GROQ_MODELS,
  EMBEDDING_DIMENSIONS,
};
