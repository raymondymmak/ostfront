# Fix playtest UI friction: click-to-order, tray click, consistent badges, teach difficulty

**Status:** proposed  
**Date:** 2026-12-15

## Context

A 13-tester playtest swarm found the campaign loop fighting the player in small, compounding ways: Play Again reopened the finished save with the old Chief-of-Staff chat still in session storage; floating papers opened exactly on top of the Orders paper, burying its formation checkboxes and the Close-the-fortnight button; clicking a stowed desktop tray tab did nothing (drag-up or Enter only); ordering required dragging arrows, so a plain click on a province then its target never queued; Kraków's "★ 2 VP" badge counted a home city toward a scoreboard that only totals the 9 eastern VP; the province panel could show "Fortification 2 / 3" beside a "Fortified to level 3" reason; the Chronicle filled with repeated supply notices ahead of battle results; `/teach` had no difficulty choice; and the board gave no sense of where the front was moving.

## Decision

UI-only fixes; engine values are consumed as-is and no scoring, supply, or combat rule changes.

- `playAgain()` in `game-app.tsx` shares the Restart teardown (`clearCampaignLocalState`): `clearGame()`, fresh local game, `clearAdvisorChatHistory()` (session-storage chat dropped even though the panel unmounts for setup), queue/log/selection cleared, chat epoch bumped.
- Newly opened papers nudge off the Orders rect (`nudgeOpenedWindowOffOrders` in `lib/ui/table-windows.ts`, mirrored for `/teach`), and the Orders panel pins Close-the-fortnight in a footer (`orders-footer`) outside its scroll area.
- A desktop tray click with no drag restores the paper (`onRestore`); a real drag still lifts/reorders and suppresses the trailing click.
- Click-to-order shares one pure reducer (`lib/ui/click-order.ts`): click arms an origin, second click queues via the existing `onDraw`/`previewMarch` validation, re-click disarms. MapLibre and the SVG fallback both use it; arrow-drag and chip-drag are unchanged.
- Objective and fortification copy share single display sources (`lib/ui/objective-display.ts`, `lib/ui/fort-display.ts`): eastern objectives are the only "★ N VP" score badges (map ★ follows the same rule), Kraków reads "Home city ★ 2 · defended, not in the 9 VP score", and fortification shows one effective-level line (`fort` + `fortPending`).
- `routineLog` emits battles first, collapses supply notices to two per family plus one "+N more supply notices" line, and `routineLogByTurn` never repeats a supply notice from an earlier fortnight. Battle rows are styled prominent in the Chronicle.
- `/teach` gains a difficulty selector (`teach-difficulty`) sent to session/hint/coach/resolve; `authoritativeLessonState(lessonId, variant, difficulty)` scales only the Russian lesson defenders relative to the previously hard-coded easy board (campaign factors normalised so easy = authored board).
- The board gains subtle front emphasis (`lib/ui/front-emphasis.ts`, `front-outline` layer): contact-line provinces, threatened Central provinces (outmatched, starved, or encirclement-risk), and the next eastern objective get border emphasis only — fills, lenses, and drag behaviour are untouched. Exposed as `data-front-ids` / `data-threat-ids` / `data-next-objective`.

## Consequences

Play Again and Restart always land on a clean setup with no stale save or chat. Orders controls stay reachable when other papers open. Clicking is now an obvious way to order, with dragging preserved. Badges can no longer contradict the scoreboard or themselves. The Chronicle leads with battles. Teach difficulty changes the drill the player actually resolves. Preserves the #78 phone viewport lock and #80 selected-province/advisor retry behaviour; demo-check steps are unchanged.
