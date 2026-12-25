# ADR 024: Live fortnights stay on Stavka

**Status:** proposed  
**Date:** 2026-12-24

## Context

`playTurn` waited on `fetchGmWithCascade` whenever `OPENAI_API_KEY` or `LLM_API_KEY` was set. Production has both names. On success the live path still kept Stavka proposals, events, and narration, and copied at most two diplomacy lines. The model call added seconds of wait and thousands of tokens per fortnight for flavour Stavka already writes. Worst case the turn budget is 90s.

## Decision

`playTurn` always builds the GM turn from Stavka. It does not call the turn cascade. The Chief of Staff and the teach coach still use `llmChatChain`. `lib/gm/cascade.ts` stays for unit tests. Chronicle badge for new records is **Staff simulation**. Older stored records may still say **Game master**.

## Consequences

- Closing a fortnight no longer depends on provider latency or token spend.
- Diplomacy lines are Stavka’s six canned sentences, not model prose.
- Cascade tests call `fetchGmWithCascade` directly. `demo-check` requires the Staff simulation badge on a fresh campaign.
- ADR 018 still describes the provider chain used by the coach.
