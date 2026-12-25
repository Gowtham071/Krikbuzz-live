# Architecture

```
simulator -> Postgres transaction -> bus (local or Redis) -> WebSocket hub -> fans
                                  \-> commentary (async) -> update ball -> bus
browser  -> REST API -> Postgres
                     \-> LLM (classify, moderate, summarise)
```

| File | Job |
|---|---|
| src/engine.js | Pure cricket and scoring rules |
| src/match.js | Ball writes, predictions, simulator |
| src/hub.js | Ordered WebSocket delivery and replay |
| src/bus.js | Redis pub/sub |
| src/ask.js, commentary.js, moderation.js, llm.js | AI features |

## How a reconnecting fan gets missed balls

The client remembers the last `seq` and connects with `since=<seq>`. The hub adds the client to the live set immediately, with a promise chain whose first job is the database replay. Live balls queue behind it, so order is kept, and `seq <= last` is skipped, so nothing repeats. If a live ball arrives with a jump in `seq` (a lost pub/sub message), the hub refills the gap from the database first.

## Prediction locking

The simulator takes `FOR UPDATE` on the match row while writing a ball. A prediction takes `FOR SHARE` on the same row, checks that the over has not started, then inserts. The two cannot interleave. A unique key on (user, match, innings, over) blocks double predictions, including from parallel requests. Scoring happens in the same transaction as the ball that ends the over.

## How the AI is stopped from inventing numbers

- **Ask:** the model only picks one label from a fixed list. Code computes the answer from stored balls. Model text never reaches the user. Without a model, a keyword matcher picks the label. Anything else is refused.
- **Commentary:** the model sees only that ball's fields. A line containing any other number, or words like "fifty" or "record", is discarded.
- **Summary:** highlights are built by code. The model paragraph is discarded if it has a number not in them.

These checks cover numbers, not every possible wrong adjective.

## Security

scrypt password hashes, HS256 tokens (7 days), role read from the database on each request, parameterised SQL, `textContent` only in the client, body and message size limits, rate limits on login, chat and ask.

## What breaks first at 100,000 fans

1. **WebSocket fan-out.** Each instance serialises and sends every message to every socket on one thread. First fixes: serialise once per message instead of once per client, then add instances behind a load balancer with Redis pub/sub (about 10k to 20k sockets each is a planning guess to be load tested).
2. **Reconnect storms.** Many clients replaying at once hit Postgres. Keep recent balls in an in-memory ring buffer per instance.
3. **REST reads** such as the leaderboard after each over. Compute once per over and cache or push it.
4. **LLM quota.** Commentary is already generated once per ball for everyone; moderation would need a paid tier and a queue.

## Scaling across instances

Set `REDIS_URL` on all instances and `SIMULATOR=off` on all but one. Balls and chat go through Redis; rate limits are shared in Redis. LLM budgets are per instance. The simulator instance has no automatic failover.

## Data model

| Table | Columns | Key |
|---|---|---|
| users | id, email, name, password (scrypt hash), role (fan or admin) | id; email is unique |
| matches | id, state (JSON: score, over, batters, seq) | id |
| balls | match_id, seq, innings, over_no, data (JSON) | (match_id, seq) |
| predictions | user_id, match_id, innings, over_no, bucket, points | unique (user_id, match_id, innings, over_no) |
| chat | id, match_id, user_id, name, text, at | id |
| summaries | match_id, innings, data (JSON) | (match_id, innings) |

`predictions.user_id` and `chat.user_id` reference `users.id`.
