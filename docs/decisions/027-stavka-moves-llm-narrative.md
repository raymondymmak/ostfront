# ADR 027: Stavka moves first, then the LLM writes the chronicle

**Status:** proposed  
**Date:** 2026-12-24

## Context

On earlier `main`, `playTurn` waited on `fetchGmWithCascade` before the engine resolved. The live path then kept Stavka proposals, events, and narration, and copied at most two diplomacy lines. The model was asked for a full GM turn, including orders it was not allowed to use. That added provider wait and a large prompt for flavour.

Skipping the turn LLM entirely made fortnights fast and canned. Raymond wants the model to keep writing text, without letting it choose Russian moves.

## Decision

`playTurn` locks Russian orders with Stavka, resolves the fortnight, then — when a key is set — asks the narrative cascade for `narration`, `diplomacy`, and `press` grounded in those orders and the resolved record. The model does not propose moves. Timeout, failure, or no key keeps Stavka's canned chronicle text and does not block the turn. Chronicle badge is **Game master** when the model wrote the text, otherwise **Staff simulation**. The badge title records that Stavka owned the orders.

## Consequences

- Russian moves stay deterministic and do not wait on the model.
- Closing a fortnight may still wait on narrative latency when a key is set; fallback is canned text.
- The turn prompt is the resolved brief, not a full proposal schema.
- The skip-LLM draft that briefly used number 024 is replaced by this record; 024 is the scoring / concentration / supply fall-back ADR from #86.
