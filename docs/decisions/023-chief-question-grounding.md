# Answer the Chief's actual question from engine facts

**Status:** proposed (lands on merge)
**Date:** 2026-12-15

## Context

In the 13-tester playtest swarm every tester reported the same canned Chief reply ("What axis are you weighing this fortnight? … is the strongest contact"). Two paths caused it: the offline/rules coach fell through to that strongest-contact line for almost any unhandled question, and the LLM prompt's GAME_FACTS never described the province the player actually named, what changed since the last fortnight, or empty provinces bordering Russia — so even a live model had nothing grounded to answer "Krakow is safe, right? I can leave it empty?" with. The panel also dropped `stance` when restoring chat history, so restored replies had no `data-coach-stance`.

## Decision

1. **Question focus in GAME_FACTS** (`lib/gm/advisor-game-facts.ts`): `renderAdvisorGameFacts` takes the latest user message and the chronicle log. Provinces named in the question (catalog names/aliases, ASCII-folded; home objective and map selection as fallbacks via `mentionedProvinceIdsForQuestion`) get a `Question focus:` line — controller, supply with the 30 march floor / 60 converging flank floor when relevant, fort, garrison strength (explicitly "empty of Central formations"), depot, the strongest enemy neighbor that could march in with its engine attack preview, and queued orders touching it. A `Since last turn:` line summarizes the last closed fortnight's control changes, battles, and rejected orders, and an `Unguarded Central provinces:` line names empty Central provinces bordering fielded enemy neighbors. Lines stay capped at 12, prioritized after calendar/selection. Threat-preview ratios for asked-about provinces join the allowed-odds set (`questionThreatOddsTrimmed`), so quoting one is grounded, not invented.
2. **Question-first rules routing** (`rulesQuestionReply` in `lib/gm/campaign-coach.ts`): the offline/rules coach answers safety-of-named-province, supply, specific-queued-attack, what-changed, and objective questions from the same engine numbers before any generic fallback, with explicit stances (`warn` for an empty threatened province, `confirm` for a garrisoned safe one). The strongest-contact line now fires only for best/strongest/what-should-I-do questions. The LLM prompt adds a `LATEST_QUESTION` section and harness rules against reusing the stock line.
3. **Stance always present** (`components/advisor-panel.tsx`): stance is validated against `probe|warn|confirm|brief`, persisted in session history, and defaults to `brief` — restored or legacy replies always render `data-coach-stance`.

**Follow-ups on the draft (Tester A/B):** safety is threat-based, not empty-vs-garrisoned — a 10-strength Kraków next to a 126-strength neighbor whose preview wins is `warn`, never `confirm`. Odds/attack questions with nothing queued quote the `Candidate attack preview` GAME_FACTS line (`bestCandidateAttack`: same marching-column selection as DISPATCH contacts, one engine figure). Nonsense and off-topic English get a short grounded redirect (queue, home strength, next object) instead of any contact line — detection requires a campaign-relevant content word, so fluent non-map questions (weather, jokes) redirect while acknowledgments and short elliptical follow-ups still reach the normal flow. Safety/odds-shaped questions about places off the map redirect the same way, and elliptical safety follow-ups resolve to the last named province. Candidate previews honor every named pin (origin, target, formation via `candidateAttackForQuestion`): both-pinned questions price that exact column, a named formation prices only its own units, and un-isolatable pins answer "can't isolate" — never a substituted origin's figure (Tester B).

Sprint 1 guarantees are unchanged: no orders filed or prescribed, no invented odds (threat/candidate ratios come only from `engagementOdds` previews), hedge scrub, timeout + Retry, selected-province facts, and the `probe|warn|confirm|brief` harness JSON.

## Consequences

- `tests/chief-question-grounding.test.ts` proves varied questions get varied, grounded answers (empty Kraków, garrisoned Kraków, queued-attack odds, supply threat, what-changed, objectives) and that every reply carries a valid stance.
- Three new coach-eval fixtures (`krakow-empty-home`, `queued-attack-question`, `supply-threat-question`) bring the offline eval to 21 scenarios; ARCHITECTURE.md and FEATURES.md describe the new GAME_FACTS lines.
- Mention detection lives in `advisor-game-facts.ts` (`collectMentionedProvinceIds`, re-exported from `campaign-coach.ts`); both the prompt facts and the rules router share it, so the two paths cannot drift apart on which province was asked about.
