const test = require('node:test');
const assert = require('node:assert');
const engine = require('../src/engine');
const { inningsCard } = require('../src/stats');
const { answerFor, keywordIntent, outOfScope, REFUSAL } = require('../src/ask');
const { localAbuse } = require('../src/moderation');
const { memoryLimiter } = require('../src/ratelimit');
const { isGrounded, templateLine } = require('../src/commentary');

const play = (outcomes) => {
  let state = engine.initialState();
  const balls = outcomes.map((o) => { const r = engine.applyBall(state, o); state = r.state; return r.ball; });
  return { state, balls };
};

test('wides and no-balls add runs but are not legal balls', () => {
  const { state, balls } = play([{ runs: 0, extras: 1, extraType: 'wide' }, { runs: 2, extras: 1, extraType: 'noball' }, { runs: 4 }]);
  assert.equal(state.runs, 8);
  assert.equal(state.legalBalls, 1);
  assert.equal(balls[2].score.overs, '0.1');
});

test('over ends after six legal balls and seq only increases', () => {
  const { balls, state } = play([{ runs: 0, extras: 1, extraType: 'wide' }, ...Array(7).fill({ runs: 1 })]);
  assert.equal(balls[6].overComplete, true);
  assert.equal(balls[7].over, 2);
  assert.deepEqual(balls.map((b) => b.seq), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(state.runs, 8);
});

test('ten wickets end the innings, then the chase starts with a target', () => {
  const { balls } = play([{ runs: 6 }, ...Array(10).fill({ runs: 0, wicket: 'bowled' }), { runs: 1 }]);
  assert.equal(balls[10].inningsComplete, true);
  assert.equal(balls[11].innings, 2);
  assert.equal(balls[11].score.target, 7);
});

test('the simulator loops through many innings without breaking', () => {
  let state = engine.initialState();
  for (let i = 0; i < 3000; i++) {
    const r = engine.applyBall(state, engine.randomOutcome());
    assert.ok(r.ball.batter && r.ball.bowler);
    assert.ok(r.state.wickets <= 10 && r.state.legalBalls <= 120);
    state = r.state;
  }
  assert.ok(state.innings > 10);
});

test('prediction scoring: 10 exact, 3 neighbouring, 0 otherwise', () => {
  assert.equal(engine.scorePrediction('0-5', 5), 10);
  assert.equal(engine.scorePrediction('0-5', 6), 3);
  assert.equal(engine.scorePrediction('0-5', 11), 0);
  assert.equal(engine.scorePrediction('11+', 10), 3);
});

test('an over locks as soon as it starts', () => {
  const start = engine.initialState();
  assert.equal(engine.isOpen(start, 1, 1), true);
  const { state } = play([{ runs: 1 }]);
  assert.equal(engine.isOpen(state, 1, 1), false);
  assert.equal(engine.isOpen(state, 1, 2), true);
  assert.equal(engine.isOpen(state, 1, 3), false);
  assert.equal(engine.isOpen(state, 2, 1), true);
});

test('scorecard: run outs are not credited to the bowler', () => {
  const card = inningsCard(play([{ runs: 4 }, { runs: 0, wicket: 'runout' }, { runs: 0, wicket: 'bowled' }]).balls);
  assert.equal(card.runs, 4);
  assert.equal(card.wickets, 2);
  assert.equal(card.bowlers[0].wickets, 1);
});

test('ask answers from data and refuses the rest', () => {
  const { balls } = play([{ runs: 4 }, { runs: 6 }]);
  assert.match(answerFor(keywordIntent('Who is the top scorer?'), 'Who is the top scorer?', balls), /Arjun.*10 runs off 2 balls/);
  assert.equal(answerFor('unsupported', 'x', balls), REFUSAL);
  assert.ok(outOfScope('Who will win?'));
  assert.ok(outOfScope('What did he score in the 2011 World Cup?'));
  assert.equal(keywordIntent('how is the weather'), 'unsupported');
  assert.match(answerFor('top_scorer', '', []), /No balls/);
});

test('local moderation blocks abuse, including simple leetspeak, not cricket talk', () => {
  assert.ok(localAbuse('you are an 1d10t'));
  assert.ok(localAbuse('Stupid umpire'));
  assert.ok(!localAbuse('What a shot! Class batting'));
});

test('rate limit: 5 per 10 seconds', async () => {
  let now = 0;
  const limit = memoryLimiter(5, 10000, () => now);
  for (let i = 0; i < 5; i++) assert.ok(await limit('u'));
  assert.ok(!(await limit('u')));
  now = 10001;
  assert.ok(await limit('u'));
});

test('commentary with invented numbers is rejected', () => {
  const [ball] = play([{ runs: 4 }]).balls;
  assert.ok(isGrounded('Arjun drives it for 4!', ball));
  assert.ok(!isGrounded('That takes him to 57!', ball));
  assert.ok(!isGrounded('A brilliant fifty!', ball));
  assert.match(templateLine(ball), /FOUR/);
});
