// Match storage and the simulator. The matches row is locked while a ball is written or a
// prediction is accepted, so a prediction can never slip in after its over has started.
const config = require('./config');
const { query, tx } = require('./db');
const engine = require('./engine');
const { templateLine, aiLines } = require('./commentary');
const { inningsCard } = require('./stats');
const llm = require('./llm');

const MATCH_ID = 'demo';
const hasMatch = (id) => id === MATCH_ID;

async function ensureMatch() {
  await query('INSERT INTO matches (id, state) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING', [MATCH_ID, JSON.stringify(engine.initialState())]);
}
const getState = async (id) => (await query('SELECT state FROM matches WHERE id=$1', [id]))[0].state;
const latestSeq = async (id) => (await getState(id)).seq;
const ballsSince = async (id, since) => (await query('SELECT data FROM balls WHERE match_id=$1 AND seq>$2 ORDER BY seq', [id, since])).map((r) => r.data);
const inningsBalls = async (id, from, to = from) => (await query('SELECT data FROM balls WHERE match_id=$1 AND innings BETWEEN $2 AND $3 ORDER BY seq', [id, from, to])).map((r) => r.data);

/** Bowl one ball: store it, score predictions if the over ended, all in one transaction. */
async function bowl(matchId) {
  return tx(async (q) => {
    const [row] = await q('SELECT state FROM matches WHERE id=$1 FOR UPDATE', [matchId]);
    const { state, ball } = engine.applyBall(row.state, engine.randomOutcome());
    ball.matchId = matchId;
    ball.ts = Date.now();
    ball.commentary = templateLine(ball);
    await q('INSERT INTO balls (match_id, seq, innings, over_no, data) VALUES ($1,$2,$3,$4,$5)', [matchId, ball.seq, ball.innings, ball.over, JSON.stringify(ball)]);
    await q('UPDATE matches SET state=$2 WHERE id=$1', [matchId, JSON.stringify(state)]);
    if (ball.overComplete) {
      const open = await q('SELECT user_id, bucket FROM predictions WHERE match_id=$1 AND innings=$2 AND over_no=$3 AND points IS NULL', [matchId, ball.innings, ball.over]);
      for (const p of open) {
        await q('UPDATE predictions SET points=$5 WHERE user_id=$1 AND match_id=$2 AND innings=$3 AND over_no=$4', [p.user_id, matchId, ball.innings, ball.over, engine.scorePrediction(p.bucket, ball.overRuns)]);
      }
    }
    // Overs that can no longer happen (innings ended early) are void.
    if (ball.inningsComplete) await q('UPDATE predictions SET points=0 WHERE match_id=$1 AND innings=$2 AND points IS NULL', [matchId, ball.innings]);
    if (ball.seq % 100 === 0) await q('DELETE FROM balls WHERE match_id=$1 AND seq<=$2', [matchId, ball.seq - config.keepBalls]);
    return ball;
  });
}

/** Returns an error string, or null when the prediction was saved. */
async function predict(matchId, userId, innings, over, bucket) {
  return tx(async (q) => {
    const [row] = await q('SELECT state FROM matches WHERE id=$1 FOR SHARE', [matchId]);
    if (!engine.isOpen(row.state, innings, over)) return 'That over is locked or not open yet';
    const saved = await q(
      'INSERT INTO predictions (user_id, match_id, innings, over_no, bucket) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING user_id',
      [userId, matchId, innings, over, bucket],
    );
    return saved.length ? null : 'You already predicted this over';
  });
}

async function summarise(matchId, innings, publish) {
  const balls = await inningsBalls(matchId, innings);
  const card = inningsCard(balls);
  const best = [...card.batters].sort((a, b) => b.runs - a.runs)[0];
  const bowler = [...card.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const highlights = [
    `${card.battingTeam} finished ${card.runs}/${card.wickets} in ${card.overs} overs.`,
    `${best.name} top scored with ${best.runs} off ${best.balls}.`,
    `${bowler.name} had figures of ${bowler.wickets}/${bowler.runs}.`,
  ];
  const reply = await llm.chat('Write a two sentence cricket innings summary using ONLY these facts. Add no other numbers or claims.', highlights.join(' '));
  const known = new Set(highlights.join(' ').match(/\d+/g));
  const grounded = reply && (reply.match(/\d+/g) || []).every((n) => known.has(n));
  const data = { innings, summary: grounded ? reply : highlights[0], highlights };
  await query('INSERT INTO summaries (match_id, innings, data) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [matchId, innings, JSON.stringify(data)]);
  publish({ type: 'summary', matchId, ...data });
}

function createSimulator({ publish, viewers }) {
  let pending = [];
  let writing = false;

  async function commentate() {
    const batch = pending.splice(0);
    writing = true;
    try {
      for (const { seq, text } of await aiLines(batch)) {
        await query(`UPDATE balls SET data = jsonb_set(data, '{commentary}', to_jsonb($3::text)) WHERE match_id=$1 AND seq=$2`, [MATCH_ID, seq, text]);
        publish({ type: 'commentary', matchId: MATCH_ID, seq, text });
      }
    } finally { writing = false; }
  }

  async function step() {
    const ball = await bowl(MATCH_ID);
    publish(ball);
    // AI work runs after the ball is out and is never awaited, so it cannot delay the feed.
    if (viewers() > 0) pending.push(ball); // no viewers, no LLM spend
    if (pending.length >= 8 && !writing) commentate().catch((e) => console.error('commentary:', e.message));
    pending = pending.slice(-16);
    if (ball.inningsComplete) summarise(MATCH_ID, ball.innings, publish).catch((e) => console.error('summary:', e.message));
    return ball;
  }

  async function loop() {
    const started = Date.now();
    try { await step(); } catch (e) { console.error('simulator:', e.message); }
    setTimeout(loop, Math.max(200, config.tickMs - (Date.now() - started)));
  }
  return { step, start: loop };
}

module.exports = { MATCH_ID, hasMatch, ensureMatch, getState, latestSeq, ballsSince, inningsBalls, predict, createSimulator };
