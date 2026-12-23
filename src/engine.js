// Pure cricket rules: no I/O, so every rule here is unit tested.
const TEAMS = [
  { name: 'Chennai Chargers', players: ['Arjun', 'Karthik', 'Vignesh', 'Surya', 'Ashwin', 'Dinesh', 'Ravi', 'Murugan', 'Selvam', 'Natarajan', 'Prasanth'] },
  { name: 'Mumbai Mavericks', players: ['Rohan', 'Ishaan', 'Tilak', 'Hardik', 'Nehal', 'Tim', 'Piyush', 'Jasprit', 'Akash', 'Kumar', 'Arshad'] },
];
const MAX_OVERS = 20;
const MAX_WICKETS = 10;

function newInnings(innings, target = null) {
  const batting = (innings - 1) % 2;
  return {
    innings, target, batting,
    runs: 0, wickets: 0, legalBalls: 0,
    over: 0, // number of the last over that has STARTED (1-based, 0 = none yet)
    ballInOver: 0, overOpen: false, overRuns: 0,
    striker: 0, nonStriker: 1, nextBatter: 2, bowler: null,
    complete: false,
  };
}
const initialState = () => ({ seq: 0, ...newInnings(1) });

const oversText = (legal) => `${Math.floor(legal / 6)}.${legal % 6}`;
const runRate = (runs, legal) => (legal ? Number(((runs * 6) / legal).toFixed(2)) : 0);
const gameOf = (innings) => Math.ceil(innings / 2);

function scoreOf(s) {
  return {
    innings: s.innings, battingTeam: TEAMS[s.batting].name, bowlingTeam: TEAMS[1 - s.batting].name,
    runs: s.runs, wickets: s.wickets, overs: oversText(s.legalBalls), runRate: runRate(s.runs, s.legalBalls),
    target: s.target, striker: TEAMS[s.batting].players[s.striker] ?? null,
    nonStriker: TEAMS[s.batting].players[s.nonStriker] ?? null,
  };
}

/** Random delivery outcome. `rnd` is injectable so tests are deterministic. */
function randomOutcome(rnd = Math.random) {
  const r = rnd();
  if (r < 0.03) return { runs: 0, extraType: 'wide', extras: 1 };
  if (r < 0.045) return { runs: Math.floor(rnd() * 3), extraType: 'noball', extras: 1 };
  if (r < 0.095) return { runs: 0, wicket: ['bowled', 'caught', 'lbw', 'runout'][Math.floor(rnd() * 4)] };
  const table = [[0.43, 0], [0.74, 1], [0.83, 2], [0.84, 3], [0.94, 4], [1, 6]];
  const x = rnd();
  return { runs: table.find(([p]) => x < p)[1] };
}

/** Apply one delivery. Returns the next state and the ball record; never mutates the input. */
function applyBall(state, outcome) {
  let s = { ...state };
  if (s.complete) {
    const target = s.innings % 2 === 1 ? s.runs + 1 : null;
    s = { seq: s.seq, ...newInnings(s.innings + 1, target) };
  }
  const { runs = 0, extras = 0, extraType = null, wicket = null } = outcome;
  const bat = TEAMS[s.batting].players;
  const bowl = TEAMS[1 - s.batting].players;

  if (!s.overOpen) { // this delivery starts a new over (a wide or no-ball counts as starting it)
    s.overOpen = true;
    s.over += 1;
    s.overRuns = 0;
    s.bowler = 10 - ((s.over - 1) % 5);
  }
  const legal = extraType !== 'wide' && extraType !== 'noball';
  const total = runs + extras;
  s.seq += 1;
  s.runs += total;
  s.overRuns += total;
  if (legal) { s.legalBalls += 1; s.ballInOver += 1; }

  const ball = {
    type: 'ball', seq: s.seq, innings: s.innings, over: s.over,
    ball: legal ? s.ballInOver : s.ballInOver + 1, legal,
    battingTeam: TEAMS[s.batting].name, batter: bat[s.striker], bowler: bowl[s.bowler],
    runs, extras, extraType, totalRuns: total, wicket,
  };

  if (wicket) {
    s.wickets += 1;
    s.striker = s.nextBatter < bat.length ? s.nextBatter : s.striker;
    s.nextBatter += 1;
  } else if (runs % 2 === 1) {
    [s.striker, s.nonStriker] = [s.nonStriker, s.striker];
  }

  const overDone = s.ballInOver === 6;
  if (overDone) {
    s.ballInOver = 0;
    s.overOpen = false;
    [s.striker, s.nonStriker] = [s.nonStriker, s.striker];
  }
  s.complete = s.wickets >= MAX_WICKETS || s.legalBalls >= MAX_OVERS * 6 || (s.target !== null && s.runs >= s.target);

  ball.score = scoreOf(s);
  ball.overComplete = overDone || s.complete;
  ball.overRuns = s.overRuns;
  ball.inningsComplete = s.complete;
  return { state: s, ball };
}

const BUCKETS = ['0-5', '6-10', '11+'];
const bucketOf = (runs) => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');
/** 10 for the right bucket, 3 for a neighbouring one, else 0. */
function scorePrediction(predicted, runs) {
  const gap = Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(bucketOf(runs)));
  return gap === 0 ? 10 : gap === 1 ? 3 : 0;
}

/** A fan may predict only an over that has not started: the next one, or over 1 of the next innings. */
function isOpen(state, innings, over) {
  const nextOverHere = innings === state.innings && !state.complete && over === state.over + 1 && over <= MAX_OVERS;
  const firstOfNext = innings === state.innings + 1 && over === 1;
  return nextOverHere || firstOfNext;
}

module.exports = { TEAMS, initialState, applyBall, randomOutcome, scoreOf, oversText, runRate, gameOf, bucketOf, scorePrediction, isOpen, BUCKETS };
