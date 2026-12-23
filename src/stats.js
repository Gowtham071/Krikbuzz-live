const { runRate, oversText } = require('./engine');

/** Scorecard for one innings, computed only from stored balls. */
function inningsCard(balls) {
  const batters = {};
  const bowlers = {};
  let extras = 0;
  let legal = 0;
  for (const b of balls) {
    const bat = (batters[b.batter] ||= { name: b.batter, runs: 0, balls: 0, fours: 0, sixes: 0, out: null });
    const bowl = (bowlers[b.bowler] ||= { name: b.bowler, legalBalls: 0, runs: 0, wickets: 0 });
    bat.runs += b.runs;
    if (b.extraType !== 'wide') bat.balls += 1;
    if (b.runs === 4) bat.fours += 1;
    if (b.runs === 6) bat.sixes += 1;
    if (b.wicket) bat.out = b.wicket;
    bowl.runs += b.totalRuns;
    if (b.legal) { bowl.legalBalls += 1; legal += 1; }
    if (b.wicket && b.wicket !== 'runout') bowl.wickets += 1; // run outs are not the bowler's
    extras += b.extras;
  }
  const last = balls[balls.length - 1];
  return {
    innings: last?.innings ?? null,
    battingTeam: last?.battingTeam ?? null,
    runs: last?.score.runs ?? 0,
    wickets: last?.score.wickets ?? 0,
    overs: oversText(legal),
    runRate: runRate(last?.score.runs ?? 0, legal),
    target: last?.score.target ?? null,
    extras,
    batters: Object.values(batters),
    bowlers: Object.values(bowlers).map((x) => ({ ...x, overs: oversText(x.legalBalls) })),
  };
}

module.exports = { inningsCard };
