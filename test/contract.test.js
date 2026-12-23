// Runs against a live server: BASE_URL=https://your-app npm run test:contract
const test = require('node:test');
const assert = require('node:assert');
const WebSocket = require('ws');

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const WS = BASE.replace(/^http/, 'ws');
let token;

async function call(path, body, auth = token) {
  const res = await fetch(BASE + path, body ? { method: 'POST', headers: { 'content-type': 'application/json', ...(auth && { authorization: `Bearer ${auth}` }) }, body: JSON.stringify(body) } : undefined);
  return { status: res.status, body: await res.json() };
}
const collect = (since, count) => new Promise((resolve, reject) => {
  const ws = new WebSocket(`${WS}/ws?matchId=demo&since=${since}`);
  const balls = [];
  const timer = setTimeout(() => { ws.terminate(); reject(new Error('timeout')); }, 30000);
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.type !== 'ball') return;
    balls.push(m);
    if (balls.length === count) { clearTimeout(timer); ws.close(); resolve(balls); }
  });
  ws.on('error', reject);
});

test('health', async () => assert.deepEqual((await call('/api/health')).body, { status: 'ok' }));

test('signup, login, and a fan cannot simulate', async () => {
  const user = { email: `t${Date.now()}@x.io`, password: 'secret123', name: 'Tester', role: 'admin' };
  const signup = await call('/api/auth/signup', user);
  assert.equal(signup.status, 201);
  assert.equal(signup.body.user.role, 'fan');
  token = (await call('/api/auth/login', user)).body.token;
  assert.ok(token);
  assert.equal((await call('/api/matches/demo/simulate', {})).status, 403);
  assert.equal((await call('/api/matches/demo/chat', { text: 'hi' }, 'bad.token.here')).status, 401);
});

test('reconnect replays missed balls in order with no gaps', async () => {
  const { body } = await call('/api/matches');
  const since = Math.max(0, body.matches[0].lastSeq - 5);
  const balls = await collect(since, 8);
  balls.forEach((b, i) => assert.equal(b.seq, since + 1 + i));
  const rest = await call(`/api/matches/demo/balls?since=${since}`);
  assert.equal(rest.body.balls[0].seq, since + 1);
});

test('one prediction per over; started overs are locked', async () => {
  const [match] = (await call('/api/matches')).body.matches;
  const guess = { ...match.nextOver, bucket: '6-10' };
  const first = await call('/api/matches/demo/predictions', guess);
  if (first.status === 201) assert.equal((await call('/api/matches/demo/predictions', guess)).status, 409);
  assert.equal((await call('/api/matches/demo/predictions', { innings: 1, over: 0, bucket: '0-5' })).status, 409);
  assert.equal((await call('/api/matches/demo/leaderboard')).status, 200);
});

test('chat: abuse 422, then rate limit 429', async () => {
  assert.equal((await call('/api/matches/demo/chat', { text: 'you idiot' })).status, 422);
  const statuses = [];
  for (let i = 0; i < 5; i++) statuses.push((await call('/api/matches/demo/chat', { text: `go team ${i}` })).status);
  assert.equal(statuses.at(-1), 429);
});

test('ask answers and refuses', async () => {
  assert.ok((await call('/api/matches/demo/ask', { question: 'What is the score?' })).body.answer);
  assert.match((await call('/api/matches/demo/ask', { question: 'Who will win?' })).body.answer, /only answer/);
});
