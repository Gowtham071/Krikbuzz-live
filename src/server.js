const http = require('http');
const path = require('path');
const express = require('express');
const config = require('./config');
const db = require('./db');
const auth = require('./auth');
const engine = require('./engine');
const match = require('./match');
const ask = require('./ask');
const { isAbusive } = require('./moderation');
const { inningsCard } = require('./stats');
const { memoryLimiter, redisLimiter } = require('./ratelimit');
const { createBus } = require('./bus');
const { createHub } = require('./hub');

const app = express();
const server = http.createServer(app);
const hub = createHub(server, match);
const bus = createBus(hub.deliver);
const sim = match.createSimulator({
  publish: bus.publish,
  viewers: () => (bus.redis ? 1 : hub.count()), // with Redis, viewers may be on other instances
});
const limiter = (name, max, ms) => (bus.redis ? redisLimiter(bus.redis, name, max, ms) : memoryLimiter(max, ms));
const chatLimit = limiter('chat', 5, 10000);
const askLimit = limiter('ask', 10, 60000);
const loginLimit = limiter('login', 100, 60000);

app.set('trust proxy', 1);
app.use(express.json({ limit: '10kb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

const bad = (res, status, error) => res.status(status).json({ error });
const isText = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const publicUser = ({ id, email, name, role }) => ({ id, email, name, role });
const session = (user) => ({ token: auth.makeToken(user.id), user: publicUser(user) });

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

app.post('/api/auth/signup', async (req, res) => {
  if (!(await loginLimit(req.ip))) return bad(res, 429, 'Too many attempts, wait a minute');
  const { email, password, name } = req.body || {};
  if (!isText(email, 254) || !/^\S+@\S+\.\S+$/.test(email)) return bad(res, 400, 'Enter a valid email');
  if (!isText(password, 200) || password.length < 6) return bad(res, 400, 'Password needs at least 6 characters');
  if (!isText(name, 40)) return bad(res, 400, 'Enter a name (up to 40 characters)');
  if (await isAbusive(name)) return bad(res, 422, 'Choose a different name');
  // The role is never taken from the request: everyone who signs up is a fan.
  const [user] = await db.query(
    'INSERT INTO users (email, name, password) VALUES ($1,$2,$3) ON CONFLICT (email) DO NOTHING RETURNING *',
    [email.toLowerCase(), name.trim(), await auth.hashPassword(password)],
  );
  if (!user) return bad(res, 409, 'That email is already registered');
  res.status(201).json(session(user));
});

app.post('/api/auth/login', async (req, res) => {
  if (!(await loginLimit(req.ip))) return bad(res, 429, 'Too many attempts, wait a minute');
  const { email, password } = req.body || {};
  if (!isText(email, 254) || !isText(password, 200)) return bad(res, 400, 'Email and password are required');
  const [user] = await db.query('SELECT * FROM users WHERE email=$1', [email.toLowerCase()]);
  if (!user || !(await auth.checkPassword(password, user.password))) return bad(res, 401, 'Wrong email or password');
  res.json(session(user));
});

app.param('id', (req, res, next, id) => (match.hasMatch(id) ? next() : bad(res, 404, 'Match not found')));

app.get('/api/matches', async (req, res) => {
  const state = await match.getState(match.MATCH_ID);
  res.json({ matches: [{ id: match.MATCH_ID, title: engine.TEAMS.map((t) => t.name).join(' vs '), status: 'live', lastSeq: state.seq, score: engine.scoreOf(state), nextOver: state.complete ? { innings: state.innings + 1, over: 1 } : { innings: state.innings, over: state.over + 1 } }] });
});

app.get('/api/matches/:id/balls', async (req, res) => {
  const since = Math.max(0, parseInt(req.query.since, 10) || 0);
  res.json({ balls: await match.ballsSince(req.params.id, since) });
});

app.get('/api/matches/:id/scorecard', async (req, res) => {
  const state = await match.getState(req.params.id);
  const summaries = await db.query('SELECT data FROM summaries WHERE match_id=$1 ORDER BY innings DESC LIMIT 1', [req.params.id]);
  res.json({ card: inningsCard(await match.inningsBalls(req.params.id, state.innings)), summary: summaries[0]?.data ?? null });
});

app.post('/api/matches/:id/predictions', auth.requireRole('fan', 'admin'), async (req, res) => {
  const { innings, over, bucket } = req.body || {};
  if (!Number.isInteger(innings) || !Number.isInteger(over) || !engine.BUCKETS.includes(bucket)) return bad(res, 400, 'Send innings, over and a bucket of 0-5, 6-10 or 11+');
  const error = await match.predict(req.params.id, req.user.id, innings, over, bucket);
  if (error) return bad(res, 409, error);
  res.status(201).json({ ok: true, innings, over, bucket });
});

app.get('/api/matches/:id/leaderboard', async (req, res) => {
  const rows = await db.query(
    `SELECT u.id AS "userId", u.name, COALESCE(SUM(p.points),0)::int AS points, COUNT(p.points)::int AS scored
     FROM predictions p JOIN users u ON u.id=p.user_id WHERE p.match_id=$1
     GROUP BY u.id, u.name ORDER BY points DESC, scored ASC, u.id LIMIT 20`,
    [req.params.id],
  );
  res.json({ leaderboard: rows });
});

app.get('/api/matches/:id/chat', async (req, res) => {
  const rows = await db.query('SELECT id, name, text, at FROM chat WHERE match_id=$1 ORDER BY id DESC LIMIT 50', [req.params.id]);
  res.json({ messages: rows.reverse() });
});

app.post('/api/matches/:id/chat', auth.requireRole('fan', 'admin'), async (req, res) => {
  const text = req.body?.text;
  if (!isText(text, 280)) return bad(res, 400, 'Message must be 1 to 280 characters');
  if (!(await chatLimit(req.user.id))) return bad(res, 429, 'Slow down: 5 messages per 10 seconds');
  if (await isAbusive(text)) return bad(res, 422, 'Message blocked by moderation');
  const [message] = await db.query('INSERT INTO chat (match_id, user_id, name, text) VALUES ($1,$2,$3,$4) RETURNING id, name, text, at', [req.params.id, req.user.id, req.user.name, text.trim()]);
  bus.publish({ type: 'chat', matchId: req.params.id, ...message });
  res.status(201).json({ message });
});

app.post('/api/matches/:id/ask', auth.requireRole('fan', 'admin'), async (req, res) => {
  const question = req.body?.question;
  if (!isText(question, 200)) return bad(res, 400, 'Ask a question of up to 200 characters');
  if (!(await askLimit(req.user.id))) return bad(res, 429, 'Too many questions, wait a minute');
  const intent = await ask.classify(question);
  const state = await match.getState(req.params.id);
  const game = engine.gameOf(state.innings);
  const balls = await match.inningsBalls(req.params.id, game * 2 - 1, game * 2);
  res.json({ answer: ask.answerFor(intent, question, balls) });
});

app.post('/api/matches/:id/simulate', auth.requireRole('admin'), async (req, res) => {
  const count = Math.min(12, Math.max(1, parseInt(req.body?.balls, 10) || 1));
  const balls = [];
  for (let i = 0; i < count; i++) balls.push(await sim.step());
  res.json({ balls });
});

app.use('/api', (req, res) => bad(res, 404, 'Not found'));
app.use((err, req, res, next) => {
  if (!err.status || err.status >= 500) console.error(err);
  bad(res, err.status || 500, err.status ? 'Bad request' : 'Something went wrong');
});

async function main() {
  await db.migrate();
  await match.ensureMatch();
  await auth.seedAdmin();
  server.listen(config.port, () => console.log(`Krikbuzz Live on :${config.port}`));
  if (config.simulator) sim.start();
}
main().catch((e) => { console.error(e); process.exit(1); });
