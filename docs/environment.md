# Environment variables

## Backend (Worker secrets / `.dev.vars`)

| Variable | Required | Purpose |
|----------|----------|---------|
| `DATABASE_URL` | Yes | Neon Postgres connection string (tables are created automatically) |
| `JWT_SECRET` | Yes | Signs user JWTs; admin secret is this + `-admin` |
| `GROQ_API_KEY` | Yes | Chat, tool calling, image prompt enhance ([console.groq.com/keys](https://console.groq.com/keys)) |
| `GOOGLE_CLIENT_ID` | For Google | OAuth client id |
| `GOOGLE_CLIENT_SECRET` | For Google | OAuth client secret |
| `GOOGLE_SIGNIN_REDIRECT_URI` | Recommended | Sign-in callback URL |
| `GOOGLE_CONNECT_REDIRECT_URI` | Recommended | Connect callback URL |
| `GOOGLE_REDIRECT_URI` | Fallback | Shared redirect if separate URIs unset |
| `FRONTEND_URL` | Recommended | CORS allowlist origin |
| `ADMIN_PASSWORD` | For admin | Enables admin login |
| `ADMIN_USERNAME` | No | Default `admin@tomai.com` |
| `GMAIL_USER` | For email | Gmail address that sends OTPs, task alerts and reminders |
| `GMAIL_APP_PASSWORD` | For email | App password for that account ([create one](https://myaccount.google.com/apppasswords); needs 2-Step Verification) |
| `SENDGRID_API_KEY` | Optional | Alternative mail transport (used only if Gmail is not set) |
| `OPENAI_API_KEY` | Optional | Enable `gpt-*` models |
| `ANTHROPIC_API_KEY` | Optional | Enable `claude-*` models |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | For GitHub | GitHub OAuth App — enables the GitHub connector (optional `GITHUB_SCOPES`, default `read:user read:org`; add `repo` for private repos) |
| `NOTION_CLIENT_ID` / `NOTION_CLIENT_SECRET` | For Notion | Notion public integration — enables the Notion connector |
| `SLACK_CLIENT_ID` / `SLACK_CLIENT_SECRET` | For Slack | Slack app (user token scopes) — enables the Slack connector; Slack requires an **https** redirect URL |
| `CONNECTOR_REDIRECT_URI` | Optional | Extra allowed connector redirect, default `<frontend>/connect/callback` |
| `ALLOW_DEV_OTP` | Local only | `true` returns the OTP in the API response when email sending fails |
| `NODE_ENV` | No | `development` shows full error details |

### Bindings (in `wrangler.toml`, not secrets)

| Binding | Purpose |
|---------|---------|
| `AI` (`[ai] binding = "AI"`) | Cloudflare Workers AI — RAG embeddings with `@cf/baai/bge-base-en-v1.5` (768-d). Needs `npx wrangler login` and a workers.dev subdomain on the account; no API key. |

## Frontend (`.env`)

| Variable | Required | Purpose |
|----------|----------|---------|
| `REACT_APP_API_URL` | Recommended | API base; defaults to `/api` if unset |
| `REACT_APP_GOOGLE_CLIENT_ID` | For Google UI | Sign-in button (same value as backend `GOOGLE_CLIENT_ID`) |
| `REACT_APP_GOOGLE_SIGNIN_REDIRECT_URI` | Recommended | Must match Google Console + backend |
| `REACT_APP_GOOGLE_CONNECT_REDIRECT_URI` | Recommended | Connect flow redirect |
| `REACT_APP_GOOGLE_REDIRECT_URI` | Fallback | Shared redirect |
| `REACT_APP_USE_3D` | No | Enable 3D assets |
| `REACT_APP_LOGO_*` / `REACT_APP_HERO_MODEL` | No | Custom logo / hero GLB paths |

See [Custom assets](./assets.md) for asset-related env flags.

## Local example snippets

**Backend `.dev.vars` (do not commit secrets):**

```env
DATABASE_URL=postgresql://user:password@ep-xxxx-pooler.region.aws.neon.tech/neondb?sslmode=require
JWT_SECRET=long-random-string
GROQ_API_KEY=gsk_...
GMAIL_USER=you@gmail.com
GMAIL_APP_PASSWORD=abcdefghijklmnop
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GOOGLE_SIGNIN_REDIRECT_URI=http://localhost:3000/auth/google/callback
GOOGLE_CONNECT_REDIRECT_URI=http://localhost:3000/auth/google/callback
FRONTEND_URL=http://localhost:3000
ADMIN_PASSWORD=...
ALLOW_DEV_OTP=true
```

**Frontend `.env`:**

```env
REACT_APP_API_URL=http://localhost:8787/api
REACT_APP_GOOGLE_CLIENT_ID=...
REACT_APP_GOOGLE_SIGNIN_REDIRECT_URI=http://localhost:3000/auth/google/callback
REACT_APP_GOOGLE_CONNECT_REDIRECT_URI=http://localhost:3000/auth/google/callback
```
