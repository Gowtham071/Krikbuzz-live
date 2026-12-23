const llm = require('./llm');

/** Instant line built only from the ball record. Every ball gets one, LLM or not. */
function templateLine(b) {
  const who = `${b.bowler} to ${b.batter}`;
  if (b.wicket) return `${who}, OUT! ${b.batter} is ${b.wicket === 'runout' ? 'run out' : b.wicket}.`;
  if (b.extraType === 'wide') return `${who}, wide ball, one extra.`;
  if (b.extraType === 'noball') return `${who}, no ball${b.runs ? `, and ${b.runs} off the bat` : ''}.`;
  if (b.runs === 6) return `${who}, SIX! Cleared the ropes.`;
  if (b.runs === 4) return `${who}, FOUR! Finds the boundary.`;
  if (b.runs === 0) return `${who}, no run.`;
  return `${who}, ${b.runs} run${b.runs > 1 ? 's' : ''}.`;
}

// Only the fields the model may talk about.
const facts = (b) => ({
  seq: b.seq, over: `${b.over - 1}.${b.ball}`, bowler: b.bowler, batter: b.batter,
  runsOffBat: b.runs, extras: b.extras, extraType: b.extraType, wicket: b.wicket,
});

/** Reject a line that mentions a number which is not in that ball's data. */
function isGrounded(line, ball) {
  if (typeof line !== 'string' || !line || line.length > 160) return false;
  const allowed = new Set(JSON.stringify(facts(ball)).match(/\d+/g));
  if (ball.runs === 1 || ball.extras === 1) allowed.add('1');
  if (/hundred|fifty|century|hat.?trick|record/i.test(line)) return false;
  return (line.match(/\d+/g) || []).every((n) => allowed.has(n));
}

/** One LLM call writes lines for a batch of balls. Returns [{seq, text}] for grounded lines only. */
async function aiLines(balls) {
  const reply = await llm.chat(
    'You are a lively cricket commentator. For each delivery write ONE short line (under 20 words) using only that delivery\'s data. Never mention totals, records or any number not given. Reply only with a JSON array [{"seq":number,"text":string}].',
    JSON.stringify(balls.map(facts)),
    { share: 0.7, timeoutMs: 8000 }, // keep 30% of the daily quota for Ask and moderation
  );
  const rows = llm.parseJson(reply);
  if (!Array.isArray(rows)) return [];
  return rows.filter((r) => isGrounded(r?.text, balls.find((b) => b.seq === r.seq) || {}) && balls.some((b) => b.seq === r.seq));
}

module.exports = { templateLine, aiLines, isGrounded };
