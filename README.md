# Krikbuzz Live

A real-time cricket match centre: live score and ball feed, over predictions with a leaderboard, moderated fan chat, AI commentary and "Ask the match".

**Stack:** Node 22, Express, ws, Postgres, optional Redis, any OpenAI-compatible LLM, plain HTML/CSS/JS client.

## Run locally

```bash
docker compose up --build          # app on :3000 and :3001, with Postgres and Redis
```

Or with your own Postgres:

```bash
npm install
cp .env.example .env               # edit values
node --env-file=.env src/server.js
```

## Tests

```bash
npm test                                             # unit tests, no database needed
BASE_URL=http://localhost:3000 npm run test:contract # against a running server
BASE_URL=http://localhost:3000 npm run load          # 50 WebSocket clients
```

## Deploy (Render + Supabase)

1. Create a Supabase project in Singapore. Copy the **Session pooler** connection string.
2. On Render choose New > Blueprint and select this repo. Fill `DATABASE_URL`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `LLM_API_KEY`.
3. Free Render services sleep after 15 idle minutes. Add an uptime monitor that calls `/api/health` every 5 minutes.

## API

| Method and path | Auth | Notes |
|---|---|---|
| GET /api/health | none | |
| POST /api/auth/signup, /login | none | returns `{token, user}` |
| GET /api/matches | none | score and `nextOver` |
| GET /api/matches/:id/balls?since=seq | none | balls after `seq` (last 5000 kept) |
| GET /api/matches/:id/scorecard | none | current innings and latest summary |
| POST /api/matches/:id/predictions | fan | 409 if locked or duplicate |
| GET /api/matches/:id/leaderboard | none | |
| GET, POST /api/matches/:id/chat | POST: fan | 429 over limit, 422 abuse |
| POST /api/matches/:id/ask | fan | `{answer}` |
| POST /api/matches/:id/simulate | admin | `{balls: 1..12}` |
| WS /ws?matchId=demo&since=seq | none | `ball`, `commentary`, `chat`, `summary` |

Overs and innings are numbered from 1. Innings keep counting up as the demo loops; two innings make one game.

## Limits

- Every ball gets a data-built line at once. AI lines replace it in batches of 8, only while someone is watching, so they arrive some seconds later and stop when the daily LLM budget is used.
- If the LLM is unavailable, moderation uses the local word list only.
- Wicket alerts work only while the app is open in a tab. They are not server push.
- Offline mode shows the app shell and last saved score.
- One demo match.

## Live demo and test login

https://krikbuzz-live-lj6j.onrender.com

Fan account: `demo@krikbuzz.test` / `demofan123` (or sign up with any email).

## Feature status

| Feature | Status |
|---|---|
| M1 Auth and roles | Built |
| M2 Live feed and scorecard | Built |
| M3 WebSocket delivery and replay | Built; 50-client load test not yet run on the live link |
| M4 Predictions and leaderboard | Built |
| M5 Chat, rate limit, moderation | Built |
| M6 AI commentary and Ask the match | Built |
| M7 Mobile UI and accessibility basics | Built |
| G1 Redis fan-out across instances | In code; not used on the live deployment |
| G2 AI innings summary | Built |
| Voice Ask | In code (browser speech recognition); not tested |
| Offline scorecard | Partial: app shell and last saved score |
| Wicket notifications | Partial: only while the app is open in a tab |

## AI usage log

| Where | How AI was used |
|---|---|
| Application code, tests and docs | Written with help from an AI assistant (Claude) |
| "Ask the match" fix | Claude found the wrong answers and wrote the fix |
| Deployment (Supabase, Render, UptimeRobot) | Done by me, following Claude's step-by-step guidance |
| Inside the app | Gemini for commentary, question classification, moderation and summaries |
