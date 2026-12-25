# Ostfront architecture

Turn-based browser wargame (Next.js, TypeScript, MapLibre) for the Gorlice–Tarnów offensive, May–July 1915. This document is a **codemap**: where requests go, what owns truth, and which files to open when debugging.

Raymond’s learning question — *where is the POST, turn guard, and server→client send-back?* — is answered in **Turn flow** below.

**Related:** `README.md` (introduction), `docs/RULES.md` (full player rules), `docs/DEVELOPMENT.md` (local run and env), `FEATURES.md` (QA-visible behaviour), `docs/decisions/` (ADRs).

---

## Bird’s-eye view

```text
Browser (components/game-app.tsx)
    │  POST { gameId, expectedTurn, orders }
    ▼
app/api/turn/route.ts          ← turn guard, load store, resolve, commit
    ├─ lib/api/turn-guard.ts
    ├─ lib/campaign/store.ts   ← Upstash Redis or in-memory
    ├─ lib/campaign/resolve-turn.ts → lib/gm/index.ts playTurn
    │       └─ lib/engine/turn.ts resolveTurn
    └─ lib/campaign/public-state.ts stripSeedFromState
    │  JSON { gameId, state, record }
    ▼
Browser updates map, optional Log drawer chronicle, clears order queue
```

| Layer | Role | Search here |
| --- | --- | --- |
| `app/` | Pages and HTTP routes | `app/api/*/route.ts` |
| `components/` | Map, HUD, panels | `game-app.tsx` (branches to `campaign-start.tsx` pre-Begin), `war-map.tsx`, `hud.tsx`, `hud-options-menu.tsx`, `floating-window.tsx`, `document-tray.tsx`, `ohl-orders-window.tsx`, `odds-bar.tsx` |
| `lib/ui/` | Client-only UX helpers (not engine truth) | `legal-targets.ts`, `odds-band.ts`, `goal-copy.ts`, `campaign-shell.ts`, `table-windows.ts`, `teach-windows.ts`, `document-tray.ts`, `window-drag.ts`, `use-desktop-shell.ts`, `map-hover.ts`, `map-target-style.ts`, `click-order.ts`, `front-emphasis.ts`, `objective-display.ts`, `fort-display.ts`, `types.ts` |
| `lib/engine/` | Rules of war (ground truth) | `turn.ts`, `simultaneous.ts`, `combat.ts` |
| `lib/gm/` | Orders → proposals, narrative cascade, advisor | `index.ts`, `interpret.ts`, `cascade.ts`, `advisor.ts` |
| `lib/ai/` | Rule-based Stavka | `stavka.ts` |
| `lib/campaign/` | Server saves, public JSON | `store.ts`, `resolve-turn.ts`, `public-state.ts` |
| `lib/redis/` | Upstash REST client, env, test fake | `env.ts`, `client.ts`, `fake-client.ts` |
| `lib/data/` | Scenario, map, objectives | `scenario.ts`, `objectives.ts`, `theater-geometry.json` |
| `lib/news/` | Post-turn headline cards (client-only) | `select.ts`, `lore.ts`, `images.ts`, `battle.ts`, `types.ts` |
| `lib/teach/` | Lesson drills (no full campaign) | `lessons.ts`, `resolve.ts`, `record.ts` |
| `tests/` | Vitest specs per mechanic | `npm test` |
| `scripts/` | Map build, balance sim, `demo-check` | `scripts/demo-check.mjs` |
| `.github/workflows/ci.yml` | `typecheck`, `lint`, `test`, webpack `build` | CI job `check` |

Stack: Next.js App Router, React client components for the game shell, server routes for adjudication. Map rendering uses MapLibre (`components/war-map.tsx`, worker in `public/maplibre-gl-worker.mjs`).

**Site chrome:** Ostfront compass mark (`assets/branding/ostfront-logo-1024.png`) drives `app/favicon.ico` (16/32/48), `app/icon.png`, `app/apple-icon.png` (metadata file conventions), PWA PNGs under `public/icons/`, and `public/manifest.webmanifest` (`theme_color` / `background_color` `#0d1e3d`). HUD title pairs the mark with the wordmark (`components/hud.tsx`).

### Map rendering (`components/war-map.tsx`)

| Piece | Role |
| --- | --- |
| `lib/map/province-label-layers.ts` | GeoJSON for `province-labels` / `province-counters`, glyph URL, counter pill image |
| `lib/map/war-map-layers.ts` | Layer stack: rail casing+track above borders (under labels/counters), symbol labels above selection outline, feature-state `role` fills |
| `lib/map/province-paint.ts` | Shared fill/lift/`roleFor` for MapLibre and `components/svg-map.tsx` fallback. Overlay `resources` shades `provinceResourceYield` (local mp+ip; national multipliers stay off the colour) |
| `lib/map/target-highlight.ts` | Feature-state roles + `target-fill` opacity pulse (snap + MapLibre paint transition) so selection switches fade like first select |
| `lib/map/lesson-highlight.ts` | `/teach` brass focus fill + target/source outlines; pulse respects `prefers-reduced-motion` |
| `lib/map/rail-lines.ts` + `shared-border.ts` | Rail paths via shared-border midpoints, not anchor-to-anchor chords |
| `lib/ui/legal-targets.ts` | `reach` + `canOrder`; Russian provinces get reach hints without orders; `neighborTargetIds` / `isNeighborOrderTarget` gate map-arrow drops (UI only — engine still validates) |
| `lib/ui/drag-order.ts` | Pure chip-drag reducer. Chips (`components/army-chips.tsx`) show at zoom ≥ 7.4. A drop is queued only when `assessManeuvers` would accept it. An illegal target is not drawn and returns the same queue, with the engine's one-line hover (`Supply 22 < 30`, `No shared border`, `Already ordered`, `Digging in`). Edge pan is UI only. Resolution still records battles, retreats, and supply changes that are not knowable in advance |
| `lib/ui/click-order.ts` | Pure click-to-order reducer (click arms origin, second click queues via `onDraw`; drag unchanged) shared by MapLibre + SVG fallback |
| `lib/ui/front-emphasis.ts` | Contact line / threatened Central provinces / next eastern objective for the `front-outline` layer + `data-front-ids`/`data-threat-ids`/`data-next-objective` (borders only; fills/lenses untouched) |
| `lib/ui/objective-display.ts` / `fort-display.ts` | Single display sources: eastern-only ★ VP score badges (Kraków = defended home city, not in the 9 VP score) and one effective fortification line (`fort` + `fortPending`) |
| `lib/ui/selection.ts` | Click-toggle and Escape deselect in `game-app.tsx` / `teaching-app.tsx` (no startup auto-select; Province starts empty until the player clicks) |
| `lib/ui/teach-windows.ts` | Desktop `/teach` floating window ids (Lesson, Orders, Province, Legend) and z-order helpers |
| `public/fonts/` | Self-hosted MapLibre glyph PBFs (Noto Serif incl. ★/◆ ranges, Open Sans) |

Province labels are **MapLibre symbol layers**, not HTML markers. WebGL paints directly (no canvas blit). ADR 009.

### Campaign shell (general's table)

**Client lifecycle** (`lib/ui/campaign-shell.ts`, `components/game-app.tsx`): a discriminated-union reducer replaces the former `setupOpen` / `busy` / `beginBusy` / `staleCampaign` / `resultOpen` boolean lattice. States are **setup** (`begin` idle or pending) or **table** (requires `gameId`, `turn` idle or pending, optional `stale`, session `resultOpen` for the grade modal). Boot uses `peekSave()` so a local snapshot **without** `gameId` stays on setup — never the live table. `loadGame()` remains strict (server id required) for hydration and auto-save.

| Viewport | Layout |
| --- | --- |
| Desktop (`lg+`, ≥1024px) | Full-width map; no fixed 23rem right dock. Parchment floating windows (`lib/ui/table-windows.ts`, `components/floating-window.tsx`): Orders, Province, Log, Legend, Chief of Staff, Orders from OHL. Slim HUD (`components/hud.tsx`, `[data-testid=table-hud]`) keeps title / strength, treasury, VP, and grade (no provinces-held count) / date — **not** window toggles and **not** Chief of Staff; **Options** gear (`components/hud-options-menu.tsx`) sits beside the date (Restart + disabled Settings). Stowed papers sit in the bottom **document tray** (`components/document-tray.tsx`, `lib/ui/document-tray.ts`, `z-[40]`); click a tab (or drag it up, or Enter) restores at the drop / soft point with width and last height retained; drag onto the whole tray bar (highlight + insert marker) files at the drop slot, or Escape files — sideways tab drag / Alt+←/→ reorders (`trayOrder` in sessionStorage); no Stow buttons. A newly opened paper nudges off the Orders paper (`nudgeOpenedWindowOffOrders`) and Orders pins Close-the-fortnight in a scroll-external footer (`orders-footer`), so other papers never bury its checkboxes or button. Papers use z above the tray so they never paint behind it; drag and resting Y (and session restore) keep the header grip fully above the tray (map stage is below the HUD, so saved positions never sit under the top bar). Header press–drag–release with pointer capture (`lib/ui/window-drag.ts`; `pointercancel` / `lostpointercapture` still finish); file on tray / below / viewport-bottom release; height locked while dragging (optional resize handle). Default-open after Begin: Orders, Legend, OHL. Escape: news → file topmost → deselect. SessionStorage remembers open/xy/z/width/height for the tab. |
| Below `lg` | The document is exactly the phone viewport (`100dvh`, safe-area insets). `overscroll-behavior: none` stays on `html`/`body`; `overflow: hidden` is on the app frame, not the document, so a desktop wheel still scrolls a paper. Stacked map + aside; phone **document tray** (`CAMPAIGN_PHONE_TRAY_ITEMS`) swaps Orders / **Orders from OHL** / Province / **Chief of Staff** (embedded advisor) following `trayOrder`. The campaign goal is that OHL tab (`ohl-orders-window`), not a strip under the header and not the HUD strength block. Only the tab panel scrolls (`overflow-y: auto`, `overscroll-behavior: contain`). The map and army-chip layer use `touch-action: none` so a chip drag draws the order and does not scroll the page; map pan and pinch stay on when the gesture does not start on a unit. Map-corner Log stays above the legend through tablet widths (640–1023px). Compact HUD (Options gear only — no Chief of Staff) with wrapped stats; no page scroll at 390×844 or 360×740. |
| `/teach` | Same tray model (`lib/ui/teach-windows.ts`): Lesson, Orders, Province, Legend. Same slim HUD with `[data-testid=teach-goal]` (lesson title) and Options menu; hides campaign scoring. Default-open: Lesson top-left, Legend under it, Orders top-right — height caps keep the left column clear of map targets. One Resolve in Lesson (`teach-resolve`, pinned footer); Orders omits end-turn. Brass lesson-focus outlines (`data-lesson-highlights`). Below `lg`: `h-dvh` stack — capped map, bounded Lesson (`teach-lesson-stack`) with Resolve in-viewport, then phone tray swapping Orders/Province/Legend. |

**Palette tokens** (`app/globals.css`): `--paper`, `--paper-deep`, `--ink`, `--ink-muted`, `--leather`, `--brass`, `--brass-deep` / `--primary` (chrome text ≥4.5:1 on paper); faction `--faction-central` / `--faction-russia` (map paint unchanged). HUD strip (`.table-hud`, `HUD_Z` above `PAPER_DRAG_Z` so the Options dropdown is never covered by a paper drag-handle), Options menu, tray paper-tabs, map-mode/zoom, news/modals, and phone Log sheets share this chrome.

ADR 010 (campaign), ADR 011 (`/teach`), ADR 012 (document tray), ADR 013 (slim HUD Options menu), ADR 026 (playtest UI fixes: click-to-order, tray click, badge/fort consistency, teach difficulty, front emphasis).

---

## Turn flow (campaign)

### Client: close the fortnight

In `components/game-app.tsx`, `endTurn`:

1. Builds `PlayerOrder[]` from the queue (`queuedToPlayerOrders`). The Orders panel has no text field. The turn route still accepts a `text` order when one is posted.
2. Requires `game.gameId` (from `POST /api/new-game`); otherwise shows an error.
3. `fetch("/api/turn", { method: "POST", body: { gameId, expectedTurn: game.state.turn, orders } })`.
4. On success: merges `payload.state` and `payload.record` into React state, clears queue, flashes control changes, and runs `selectNewsEvents(prev, next, record)` to queue HOI4-style news cards (`NewsCardQueue`).
5. On failure: leaves map and queue unchanged; sets shell `stale` for `stale_turn` / `unknown_game` / missing `gameId`.

Local persistence: `lib/storage.ts` writes `gameId` + seed-stripped state to `localStorage` (`ostfront-1915-v1`) after play. `loadGame()` requires `gameId`; `peekSave()` reads the slot for boot. On load, a one-shot `GET /api/game?gameId=…` refreshes from the server.

### Server: `app/api/turn/route.ts`

Gate order (first failure wins):

| Step | Check | Typical HTTP |
| --- | --- | --- |
| 1 | `campaignStorageStatus()` — Redis REST creds required on Vercel | 503 `storage_unavailable` |
| 2 | `readBodyWithLimit` | 413 payload too large |
| 3 | `enforceTurnGuards` — size again, rate limit, origin/token | 429 / 403 / 401 |
| 4 | `JSON.parse` | 400 invalid JSON |
| 5 | `ServerTurnRequestSchema` (Zod) — **only** `gameId`, `expectedTurn`, `orders` | 400 schema |
| 6 | `loadStoredCampaign` | 404 `unknown_game` |
| 7 | `head.turn === expectedTurn` | 409 `stale_turn` |
| 8 | `withServerSeed(state, head.seed)` | — |
| 9 | `resolveCampaignTurn` → `playTurn` | 409 `stale_turn` / `campaign_closed` / 400 `missing_game` |
| 10 | `commitCampaignTurn` — atomic Redis Lua or in-memory serialize | 409 `storage_conflict` or `stale_turn` |
| 11 | Response | 200 `{ gameId, state: stripSeedFromState(...), record }` |

Turn guard defaults (`lib/api/turn-guard.ts`): body ≤ 512_000 bytes; 24 requests per IP per 60s per warm instance; optional `TURN_API_TOKEN` and `TURN_ALLOWED_ORIGINS`. Access (`checkAccess`): a matching `X-Ostfront-Turn-Token` or `Authorization: Bearer` value always passes; else, if `TURN_ALLOWED_ORIGINS` is non-empty, the request must carry a matching `Origin`/`Referer` (**403** if missing or not listed) and **does not need the token**; else, if only a token is configured, missing credentials yield **401**; with neither token nor allow-list, the route is open (typical local dev).

### Resolution chain

```mermaid
sequenceDiagram
  participant UI as game-app.tsx
  participant API as /api/turn
  participant Store as campaign/store
  participant GM as gm/playTurn
  participant Eng as engine/resolveTurn

  UI->>API: POST gameId, expectedTurn, orders
  API->>API: storage + body + turn guard + Zod
  API->>Store: loadStoredCampaign
  Store-->>API: head + save snapshot
  API->>API: withServerSeed
  API->>GM: resolveCampaignTurn → playTurn
  GM->>GM: interpretOrders + mockAiTurn (Stavka)
  GM->>Eng: resolveTurn
  Eng-->>GM: next state + TurnRecord (resolutions may include optional `battle` facts)
  GM->>GM: optional LLM narrative from Stavka orders + resolved record
  GM-->>API: SaveGame + record
  API->>Store: commitCampaignTurn (Lua: NX snapshot + head)
  Store-->>API: ok or 409
  API-->>UI: state (no seed), record
```

**Key functions**

- `resolveCampaignTurn` — `lib/campaign/resolve-turn.ts`
- `playTurn` — `lib/gm/index.ts`
- `mockAiTurn` → `stavkaTurn` — `lib/gm/mock.ts`, `lib/ai/stavka.ts`
- `resolveTurn` — `lib/engine/turn.ts`
- `llmNarrativeTurn` / `fetchGmWithCascade` — `lib/gm/llm.ts`, `lib/gm/cascade.ts`

### Storage layout (Upstash Redis)

`lib/campaign/store.ts` with keys from `lib/campaign/redis-keys.ts`:

| Key | Payload |
| --- | --- |
| `campaign:{gameId}:head` | `CampaignHead` — `turn`, **authoritative `seed`**, `difficulty`, `createdAt` |
| `campaign:{gameId}:turn:{n}` | `TurnSnapshot` — `SaveGame` **without** `state.seed` |

- **Create:** `CREATE_CAMPAIGN_LUA` — dual `SET NX` with 30-day TTL (`CAMPAIGN_TTL_SECONDS`).
- **Commit:** `COMMIT_TURN_LUA` — one atomic step: verify expected turn, `SET NX` on turn `N+1`, write new head. Losers → **409** (`storage_conflict` or `stale_turn`). Fixes the old Blob orphan-snapshot failure mode (ADR 004, superseded).
- **Game over:** `resolveTurn` still advances `state.turn` after a grade is set (so commit sees `expectedTurn + 1`), but leaves `state.date` on the fortnight that closed — final map stays on e.g. 11 July before the grade screen (ADR 014 / issue #62). HUD fortnight uses `Math.min(turn + 1, scenario length)`.
- **No Redis creds:** in-memory `Map` for local dev and Vitest (`campaignStorageMode(): "memory"`).
- **Vercel without creds:** `lib/campaign/availability.ts` → **503** fail closed.

Teach persistence: `teach:attempt:{day}:{id}`, `teach:belief:{attemptId}` in `lib/teach/record.ts` and `lib/teach/belief.ts`.

Legacy Blob campaigns are not migrated.

---

## Advisor / campaign coach (`POST /api/advisor`)

Phase **2G Sprint 1** advisor harness (ADR 019; clerk-no-orders still ADR 015). `components/advisor-panel.tsx` sends `{ gameId, expectedTurn, messages, queuedOrders, selectedProvinceId? }` only — **no** client `GameState`. Route: `app/api/advisor/route.ts`.

Same turn guard as turn (body limit, rate, origin/token) **plus** campaign storage: `loadStoredCampaign` → 404 `unknown_game`; `expectedTurn` mismatch → 409 `stale_turn`; `withServerSeed` for engine facts. Seed never returns to the client.

`lib/gm/campaign-coach.ts` `coachCampaign()`:

- Injects **GAME_FACTS** (`lib/gm/advisor-game-facts.ts`: fortnight calendar, legal targets, supply/depot/encirclement risks, plus per-question focus — see below) plus a **CHRONICLE** slice from `save.log` — not the full `renderSituation` board dump. The prompt also carries a `LATEST_QUESTION` line so the model answers the player's actual ask first.
- **Question grounding** (ADR 025): `renderAdvisorGameFacts(map, queued, selected, { latestUserMessage, log })` adds `Question focus:` lines for provinces named in the latest message (`mentionedProvinceIdsForQuestion` — catalog names/aliases ASCII-folded, home objective and selection as fallbacks; garrison strength, supply vs the 30/60 floors, strongest enemy neighbor + its `engagementOdds` threat preview, queued orders touching it), a `Since last turn:` line from the last `TurnRecord` (control changes, battles, rejections), and an `Unguarded Central provinces:` risk line. Threat ratios join `coachAllowedOddsTrimmed` via `questionThreatOddsTrimmed`. The offline rules coach routes the same intents first (`rulesQuestionReply`: safety/empty, supply, specific queued attack, what-changed, objectives) with explicit stances; the strongest-contact fallback fires only for best-axis questions.
- LLM via provider chain returns harness JSON `{ stance, reply, highlightProvinceId? }` (`lib/gm/advisor-harness.ts`; stances `probe|warn|confirm|brief`). Style gates and LLM retries are removed; misfires are logged; safety scrub blocks filed/prescribed orders and uninvented odds.
- Returns `{ reply, stance, highlights, source, unavailable, ordersClosed, followUp: null }`. `warn` may set `highlightProvinceId` → `WarMap` `coachHighlightIds`; `[data-testid=advisor-reply]` exposes `data-coach-stance`. The panel validates stance against the four harness values, persists it in session history, and defaults missing/legacy values to `brief`, so the attribute is never absent (ADR 025).

UI: `previewMarch` / queued orders surface depot and low-supply warnings; `WarMap` carries `data-encirclement-risk` from `lib/ui/encirclement-risk.ts`.

Coach does **not** persist chat on the server (sessionStorage only).

**Offline scenario eval** (`npm run eval:coach`): twenty-one engine-grounded fixtures in `lib/gm/coach-eval/`; Layer 1 is **safety-only** (no filed claims, no order prescription, grounded odds). `tests/coach-eval.test.ts`, `tests/advisor-game-facts.test.ts`, and `tests/chief-question-grounding.test.ts` cover fixtures, facts, question routing, and stance persistence in CI.

```mermaid
flowchart LR
  A["advisor-panel"] -->|"POST gameId + messages + queue"| B["/api/advisor"]
  B --> S["loadStoredCampaign"]
  S --> C["coachCampaign"]
  C --> D["GAME_FACTS + chronicle"]
  C --> E["optional LLM harness"]
  C --> F["stance + reply + highlights"]
  F --> A
  F --> M["WarMap coachHighlightIds"]
```

---

## Teach mode (`app/teach/`, `/api/teach/*`)

Isolated lessons (e.g. converging attacks) without a `gameId`. State is **built on the server** from lesson id + variant, not trusted from the client.

| Route | Role |
| --- | --- |
| `GET /api/teach/session` | Lesson meta, authoritative `state`, hints, trust copy; `difficulty` query (default easy) scales Russian lesson defenders via `authoritativeLessonState(lessonId, variant, difficulty)`; hint/coach/resolve accept the same field |
| `POST /api/teach/hint` | Levelled hint from `coachHints` |
| `POST /api/teach/coach` | Reasoning coach (LLM optional) |
| `POST /api/teach/resolve` | Validates orders; `teachResolveTurn`; may persist attempt to Redis |

`lib/teach/resolve.ts` uses fixed combat rolls in guided/silent variants (stated in session JSON). Belief fields are server-owned; hostile client fields → 400.

UI: `components/teaching-app.tsx`, `teach-panel.tsx` — desktop general’s-table shell (ADR 011); lesson-focus map layers via `lessonFocus` on `WarMap`.

---

## Other API routes

| Route | Purpose |
| --- | --- |
| `POST /api/new-game` | `createStoredCampaign` → `publicSavePayload` |
| `GET /api/game?gameId=` | Load latest snapshot; `withServerSeed` then strip seed in JSON |

---

## Game rules (code pointers)

Numbers below are from source, not paraphrase.

### Combat and concentric attacks (`lib/engine/combat.ts`)

- Flank multiplier: 2 prongs ×1.12, 3 ×1.22, 4+ ×1.30 (`flankMultiplier`).
- Encirclement extra defender loss fraction: **0.18** (`ENCIRCLEMENT_DEFENDER_LOSS`); applied in `simultaneous.ts` when multi-prong attack and **no retreat neighbor at turn open** (`exitAtStart.length === 0`).
- Terrain defense: plains 1, forest 1.2, urban 1.18, marsh 1.35, mountain 1.48.
- Fort: +14% defense per level (`defenderPower`).
- Die band 0.82–1.17 (`resolveCombat`).
- Concentration discount (ADR 024): in `assaultAttackPower` (`lib/engine/assault.ts`) each prong's power is scaled by `concentrationFactor` (`lib/engine/supply.ts`) — attacking strength above the launch province's supply capacity counts at 30%. Multi-origin prongs each draw on their own origin capacity, so a pincer is undiscounted; the starved-convergence path keeps its worst-prong + target-choke penalty instead. Live assaults march at `assaultSupplyFromProvince` (depot floor scaled by capacity ÷ garrison once over capacity); `attackerSupplyFromProvince` is unchanged for Stavka/advisor reads. Meeting engagements (`sidePower`) are not discounted.

### Fortify (`lib/engine/economy.ts`, `lib/engine/turn.ts`)

- Cost **2 IP** (`FORTIFY_IP_COST`); treasury deducted when proposal accepted.

### Supply (`lib/engine/supply.ts`)

- March/attack requires province supply ≥ **30** (rejection in `turn.ts`).
- Converging flank bonus needs attack supply ≥ **60** (`CONVERGING_FLANK_MIN_SUPPLY`).
- Capacity by terrain (e.g. urban 62, plains 44) plus depot +34, +6 per rail edge.
- Depot attacks floor at **72%** of network supply (`DEPOT_ATTACK_SUPPLY_FLOOR`).
- Diagnosis (`diagnoseSupply` / `describeSupplyProblem`): below 30 is **crowded** (network ≥ 30, garrison over capacity) or **cut-off** (network < 30). Refusals, hover tags (`Supply 22 < 30 · crowded`), and chronicle logistics name the cause.
- Fall-back (ADR 024): from supply < 30 a move to a friendly neighbour with higher supply is legal and pays 12% attrition + −4 morale (`fallbackAttritionLoss`); attacks still need 30. Implemented in `validateMove` (`simultaneous.ts`, attrition as hits before materialisation) and mirrored in `applyMove` (`turn.ts`). Stragglers are collected into `fallbackExhausted` and skipped by that fortnight's refit heal and morale recovery (`reinforceFaction`), so the cost persists to turn end and matches the chronicle line.

### Economy highlights (`lib/engine/economy.ts`)

- Province yield: base × (1 − unrest/100), ×0.5 when `controller !== owner`, and **0** when supply is under **30** (`INCOME_SUPPLY_FLOOR`). The HUD breakdown prints that rule once, then a terse line per held province (`1 MP, 1 IND`, or `0 (supply 27 < 30)`).
- Central Powers industry × **1.3** (`CENTRAL_INDUSTRY_MULTIPLIER`), then one round (`projectIncome` / `explainIncome`). Russian manpower ×1.12, industry ×0.55, then `DIFFICULTY_INCOME` (easy 0.62, normal 0.82, hard 1.18).
- Reinforcements: up to **8** strength at **1 manpower per 4** (`POINTS_PER_MP`) for formations in supply ≥ **50** that are not attacking (`explainRefit`). The HUD states that cost in one sentence and does not print the bill. Industry’s breakdown also shows ×1.3; manpower’s does not.
- Resources map lens (`PaintOverlayMode` `"resources"`, `[data-testid=map-mode-resources]`) shades that local yield. It does not apply the national multipliers and does not print MP/IND labels. The province panel shows the same terse yield for the selected province (`[data-testid=province-yield]`).
- Map hover notes that describe the order origin (supply under 30, no unassigned formation) appear only on that province (`mapProvinceHoverNote` in `lib/ui/legal-targets.ts`). Neighbor arrows still carry the refusal in the orders hint via `legalTargetHoverNote`.
- Recruit costs and arrivals in `RECRUIT` table (infantry 6 mp / 3 ip, etc.).
- Yards: controller match, supply ≥ **60**, depot or own urban city (`recruitmentYard`).

### Victory (`lib/data/objectives.ts`, `lib/engine/victory.ts`)

Gorlice scenario (`SCENARIOS.gorlice`):

| Objective | VP | Brilliant par turn |
| --- | ---: | ---: |
| Lemberg (`lwow`) | 4 | turn ≤ 3 (13 June) |
| Lublin | 2 | turn ≤ 5 (11 July) |
| Rovno (`wolyn`) | 3 | turn ≤ 4 (27 June) |
| Kraków (home) | 2 | must stay Central Powers |

Grade thresholds (eastern VP captured, Kraków not Russian): Decisive ≥ **7**, Victory ≥ **4**, Marginal ≥ **2**; Brilliant needs all eastern objectives on par turns and no `homeLost`. Kraków Russian at end → defeat paths in `decideFortnight`.
- Score bands (ADR 024, `scoreBreakdown`): defeat −400…−101, draw −100…199, marginal 200…399, victory 400…599, decisive 600…899, brilliant 900…1300; within-band = grade base + 10·VP + 15·spare fortnights − min(90, CP lost ÷ 5), clamped to band. `describeScore` prints the arithmetic in the campaign-end logistics line.
- Home warnings (`homeCityWarnings`): fallen home city (`lost`) and thinly held (<36 strength, `threatened`) — HUD `[data-testid=home-warning]`, chronicle `HOME CITY LOST/AT RISK` lines from `resolveTurn`, and Kraków-specific emptying/thin-garrison order notes.

---

## AI and game master

### Stavka (always runs)

`playTurn` always calls `mockAiTurn` → `stavkaTurn` for Russian **proposals**. Difficulty sets attack thresholds (`STAVKA_THRESHOLD` in `lib/ai/stavka.ts`, unchanged by ADR 023). Planning is seeded from the server campaign seed + turn (same seed replays identically; different seeds vary the opening style and jitter target scores, most on Easy). Depots/objectives keep a garrison, but a lone corps on a non-depot shoulder province (Kielce) may march/attack; a punishable home city (best single-neighbour odds ≥ `PUNISH_ALONE_RATIO` 3.0/2.25/1.60 by difficulty; empty always qualifies) overrides the breach bar (`HOME_WHILE_BREACH`) at `TOKEN_HOME_THRESHOLD` and outranks other targets; lost eastern objectives use the retake bar (`RETAKE_DISCOUNT`/`RETAKE_FLOOR`, Hard 0.85) and reserves stage beside them (`counterattackStaging`); on Easy/Normal a lone shoulder corps never attacks or reserve-marches off a province with threat ≥ 0.9 (Hard keeps the cannot-hold march, subject to `holdsTheFront`); fortification only lands in the threat band 0.95 ≤ threat < `FORTIFY_CEILING` from a province whose garrison has no march/attack order this turn (digging binds the whole garrison), since the fort applies next fortnight.

### Turn path (`lib/gm/index.ts`)

`playTurn` always takes Russian proposals and events from Stavka (`mockAiTurn` → `stavkaTurn`), then `resolveTurn`. Moves do not wait on a model. When `OPENAI_API_KEY` or `LLM_API_KEY` is set, `fetchGmWithCascade` asks for chronicle text (`narration`, `diplomacy`, `press`) grounded in those Stavka orders and the resolved record (ADR 027). Timeout, failure, or no key keeps Stavka's canned narration, diplomacy, and event summaries. `/api/turn` still allows 120s so a narrative call can finish inside `GM_BUDGET_MS`.

### LLM provider chain (`lib/gm/providers.ts`, `lib/gm/cascade.ts`)

When a key is set, live fortnights call `fetchGmWithCascade` **after** the engine has resolved. The cascade tries providers in order (ADR 018):

1. OpenAI (`OPENAI_MODEL`, default `gpt-6.1-terra`; `reasoning_effort` from `OPENAI_REASONING_EFFORT`, default `medium`) and strict `json_schema`.
2. The existing `LLM_*` client (OpenRouter in production), including `planCascade` / `LLM_MODEL_STRONG` inside that provider only.
3. Failure if neither returns valid JSON.

The first provider gets about half of `GM_BUDGET_MS` so the backup still fits. Failover covers timeout, 429, 5xx, a missing key, an empty body, and unparseable or invalid JSON. Logs name the provider and model.

### Advisor and teach coach

`/api/advisor` (`coachCampaign`) and `POST /api/teach/coach` use `llmChatChain` with the same provider order and a strict coach schema on OpenAI. The dispatch is still built in `lib/gm/advisor.ts`. They do not use the turn cascade's strong model. Model keys still matter for the Chief of Staff.

### LLM Blob logging (`lib/gm/llm-log.ts`)

Opt-in only (`LLM_LOG_BLOB`, plus `LLM_LOG_BLOB_PREVIEW` on preview). Default: console JSON only — no Blob advanced ops on the request path.

---

## Invariants and trust boundaries

| Asset | Owner | Notes |
| --- | --- | --- |
| Dice seed | Server `CampaignHead` only | Never in API JSON or turn snapshots (`stripSeedFromState` on responses) |
| Campaign snapshots | Server Redis / memory | Client sends only `gameId` + turn index + orders |
| Turn outcome | `lib/engine` | Deterministic given seed + orders + Stavka |
| Advisor map view | **Client POSTed state** | Trusts browser for briefing; does not change saved campaign |
| Teach lesson state | Server `authoritativeLessonState` | Client cannot substitute another scenario |
| localStorage save | Browser | Convenience cache; can be stale until `/api/game` sync |

Engine is **ground truth** for adjudication. AI proposes; `resolveTurn` decides.

---

## Known gaps and surprising facts

1. **Live fortnights call the narrative cascade after Stavka and the engine** — the model writes chronicle text only (ADR 027). Russian orders stay on Stavka.
2. **`measureRejectionRate` in cascade** still dry-runs a GM turn's proposals; the live narrative path no longer escalates on rejection rate because the model does not propose orders.
3. **`lib/storage.ts` is not dead code** — `game-app.tsx` still mirrors saves locally; server campaigns are authoritative for adjudication.
4. **Turn guard rate limit** is per serverless instance, not global.
5. **In-memory dev store** serializes commits per `gameId` via `runCampaignSerialized`; Redis relies on Lua for parallel safety.
6. **Treasury has no late-game sink** (ADR 024): recruiting/fortify/refit caps leave IP unspendable by the last fortnights. A stockpile-supplies order is the designed follow-up, deferred until its UI/advisor touchpoints (threads 1/4 files) are free.

---

## Glossary

| Term | Meaning |
| --- | --- |
| **Fortnight** | One turn (~two weeks); turn index 0…5 in Gorlice scenario |
| **Stavka** | Rule-based Russian AI in `lib/ai/stavka.ts` |
| **GM** | Game master package (`lib/gm/`) — interpret, LLM, advisor |
| **Cascade** | Fast LLM narrative call, optional strong-model retry (`lib/gm/cascade.ts`); runs after Stavka and `resolveTurn` |
| **Tier** | Turn importance score for model routing (`lib/gm/tier.ts`) |
| **Dispatch** | Advisor briefing blob built from engine previews |
| **Echelon** | Unit grouping / corps structure (`lib/engine/echelon.ts`) |
| **Lua CAS** | Atomic turn commit script in `lib/campaign/redis-scripts.ts` |
| **Proposal** | Typed order (move, attack, fortify, …) before resolution |
| **Chronicle** | `TurnRecord` in non-modal Log drawer (`chronicle-drawer.tsx` + `timeline-panel.tsx`); routine via `routineLog` in `lib/news/routine-copy.ts` (battles first with compact loss lines from `Resolution.battle`, supply notices collapsed per family and never repeated across fortnights), full summaries behind **Details** |
| **BattleFacts** | Optional `Resolution.battle` set in `resolveManeuvers` for assaults and meeting engagements that already log losses; includes sorted `origins` for news map arrows, plus structured pre-roll `attack`/`defense`/`ratio`/`roll`, launch-supply per origin, and converging `pooledSupply` when applicable. `/teach` grading (`lib/teach/feedback.ts`, `supply-feedback.ts`) reads these fields via `lib/teach/battle-from-record.ts` — not summary regex. |
| **applyAttack** | Thin wrapper over `resolveManeuvers` for advisor legality dry-runs and tests; live fortnights always resolve combat through `resolveManeuvers`. |
| **News card** | Client headline overlay after a fortnight (`components/news-card.tsx`, `lib/news/select.ts`); priority objective → encirclement → city → depot; wins over Log for Escape |
| **General's table** | Desktop (`lg+`) parchment floating windows for Orders / Province / Log / Legend / Advisor / OHL (clamped + scrollable); mobile keeps stacked aside (ADR 010) |

---

## CI and agents

- Local gate: `npm run typecheck`, `npm run lint -- --max-warnings=0`, `npm test`, `npm run build`.
- Preview QA: `DEMO_URL=… npm run demo-check` (see `AGENTS.md`).
- Coding agents: read this file first; update it and add an ADR when changing architecture, routes, storage, trust boundaries, or coded game rules.
