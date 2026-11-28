# Free model bake-offs

`pnpm bakeoff` scores every free model in `config/models.json` that the current env can reach, on four Delegate-shaped tasks, and writes a dated report here:

- `docs/bakeoffs/YYYY-MM-DD.md`: the table, sorted by score.
- `docs/bakeoffs/YYYY-MM-DD.json`: the same rows plus every attempt, for later comparison.

## What it measures

Each model runs each task once per round (2 rounds by default):

| Task | Passes when |
| --- | --- |
| `extraction` | The model returns JSON facts whose quotes all appear verbatim in a fixed company page. Score: share of exact quotes. |
| `tools` | In one turn, the model calls `get_weather` for Lisbon and `convert_currency` for 250 EUR to USD, and does not call the unneeded `get_time`. Score: half per correct call, minus a quarter for the extra call. |
| `writeup` | The model writes one automation opportunity from fixed evidence; another free model judges specificity and grounding from 1 to 5. Score: mean of the two, divided by 5. |
| `reasoning` | The model answers a fixed arithmetic word problem exactly. Score: 1 or 0. |

A model's score is the mean over tasks of each task's mean score across rounds, from 0 to 1. A model without tool support skips the `tools` task and scores 0 on it. The table also shows the median time to first token over the calls that answered, and each failure by kind (`timeout`, `rate_limited`, `wrong_answer`, `invalid_tool_call` and so on).

The models come from the same list the health probe uses: the free server entries whose keys are set (keyless entries need no key). Calls to one provider are spaced by its configured requests-per-minute limit.

## How to run it

```bash
pnpm bakeoff
```

It reads the owner's keys from `.env.local` (or `.env`) at the repo root, like every live test. Without keys it measures only the keyless entries. Optional settings: `BAKEOFF_ROUNDS` (default 2) and `BAKEOFF_TASKS` (comma-separated subset).

The run exits 0 even when some models score 0. It makes real calls on the owner's free-tier allowances, so it is not part of `pnpm check`.

## Reading a report

Scores describe one run on the owner's keys on one day. They are not a guarantee of availability; `/status` shows the measured availability of the last 24 hours.
