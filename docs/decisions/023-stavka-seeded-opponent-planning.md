# Stavka plans from the campaign seed and punishes token Kraków

**Status:** proposed  
**Date:** 2026-12-15

## Context

Thirteen-tester playtests (47 campaigns) found the Russian staff (`lib/ai/stavka.ts`) running the identical turn-0 orders in 6/6 games, never moving the Kielce corps, never retaking a lost objective on Hard, ignoring an empty/token-held Kraków once Central Powers held Russian soil, and fortifying provinces about to fall. Root causes were structural: the opening blanket-suppressed attacks/redeploys on Easy/Normal and ignored `state.seed`; a lone border corps was never "spare" because a border province keeps one formation; the breach bar (`HOME_WHILE_BREACH`) had no exception for a token home city; the retake discount (0.12, floor 1) applied only to Russian-owned soil, so losing Lemberg (central-owned) got no counterattack bar at all; and fortify picked the most threatened city even when its fall was already likely, although the fort only lands next fortnight.

## Decision

All changes stay inside Stavka planning in `lib/ai/stavka.ts` (ADR 001: the engine still adjudicates; Stavka still reads only the opening map and never the player's orders):

- **Seeded variation.** `seededRng(state, salt)` derives from the server seed + turn. Turn 0 picks an opening style by seed (Easy: dig or redeploy; Normal: dig, redeploy, or probe; Hard: active). Candidate scores get seeded jitter (`SCORE_JITTER`, widest on Easy). Same seed replays identically.
- **Shoulder corps.** Non-depot, non-objective provinces (`canEmptyShoulder`) may be emptied: a lone corps marches as a reserve when it cannot hold alone (threat ≥ 0.9) or its province is quiet (< 0.4), and may attack on Normal/Hard when the bar clears, or on any difficulty into an empty/token target. Depots and victory cities still keep their garrison.
- **Token Kraków.** A home objective held at ≤ 32 total strength uses `TOKEN_HOME_THRESHOLD` (0.95/0.85/0.75) regardless of breach, may pinch on Normal, and scores +250 so it is picked first.
- **Retakes.** `isRetakeTarget` = Russian-owned soil **or** any eastern objective now enemy-held. Bar is `STAVKA_THRESHOLD − RETAKE_DISCOUNT` floored at `RETAKE_FLOOR` (Easy 1.25, Normal 1.03, Hard 0.85); retake pinches fire at that bar, not Normal's 1.45. Reserves stage on the strongest Russian neighbour of a lost eastern objective (`counterattackStaging`) before attacking.
- **Fortify discipline.** Only provinces with 0.95 ≤ threat < `FORTIFY_CEILING` (1.30/1.45/1.60) and an unordered garrison are dug; a province about to fall is skipped for a holdable one.

`STAVKA_THRESHOLD`, VP values, supply, combat and economy math are unchanged (balance-thread territory); only Stavka-local bars and candidate generation moved.

## Consequences

Russian play now differs by seed and by difficulty in observable ways (opening orders, Kielce's corps, Kraków punishment, Hard retakes), and fortification stops wasting 2 IP — plus binding a garrison — on falling provinces. Retake/token bars are Stavka-local constants in `lib/ai/stavka.ts`; the balance thread should not need to touch them unless retuning `STAVKA_THRESHOLD` itself. Risk: stronger Hard counterattacks could sharpen the campaign; `tests/stavka-ai.test.ts` pins each behaviour and `tests/balance.test.ts` still gates Easy-vs-Hard grades.
