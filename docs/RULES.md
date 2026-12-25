# Ostfront rules

Authoritative mechanics for the Gorlice–Tarnów scenario (2 May–11 July 1915). The engine in `lib/engine/` is ground truth; this document describes what it does. For a short introduction, see **[README.md](../README.md)**.

## What you do

You give orders for your own formations: move along a friendly border, attack into an enemy province, fortify, or recruit. A map arrow, a neighbor button, or a formation chip dragged onto a neighbouring province all become the same orders. Chips appear when the map is zoomed in. A drop the resolver would refuse — no shared border, supply under 30, the formation already ordered or digging in — shows that province blocked, with a one-line reason such as `Supply 22 < 30`, and is not queued. The arrow is not drawn there. The chronicle still records what only the fortnight can decide: battles, retreats, and supply that changes during the turn. A unit may receive one order per turn, and a unit in a province with supply below 30 cannot advance or attack. Its one way out is to fall back: a move to a neighbouring friendly province with higher supply is still allowed, at a straggler cost (below). Entering an enemy province is always an attack.

Russia is played by Stavka, a rule-based staff. The rules engine is the source of truth. It accepts or rejects every proposal, then resolves the fortnight as one simultaneous turn. Stavka writes the Russian orders from the map as it stands when the fortnight opens. It does not see the Central Powers' orders. After the engine resolves, a model may rewrite the chronicle narration, diplomacy, and press lines from those orders and the resolved record. With no model key, or if the model times out or fails, Stavka's canned chronicle text is kept. The Chief of Staff may still use a model.

General Erich von Falkenhayn, chief of the German General Staff, coaches from the Chief of Staff panel when asked. He sees only the map the engine has already computed: ownership, supply, strengths, morale, rails, odds, victory points, and chronicle battle records. Attacks that converge on one province in the same fortnight are one battle, and he quotes that pooled figure. Those odds are against the garrison and the forts as they stand at the start of the fortnight. A simultaneous Russian march can leave a rear guard, empty the province, or meet the columns, and he says so. He never issues orders and never changes the state; he does not see the Russian orders for the fortnight. With no model key he still answers from the map and chronicle in plain staff prose.

The situation is saved in the browser under `ostfront-1915-v1`. Restarting clears it. A save from another scenario is discarded. Neighbors and rails are rebound from the catalog, so a save cannot invent borders.

## How a turn works

Both sides lock their orders from the same start-of-turn map. The order of the proposal list does not matter, and neither does which side wrote the order. The same state, orders, and seed always produce the same result. Dice are drawn in battle-key order.

1. **Digging, shocks, events, and the yards.** Entrenchments begun last fortnight finish first and raise fort level before this fortnight's battles. New fortify orders spend industry and tie up the garrison, but the level rises at the **start of the next fortnight**, not in the same battles. Game-master events share that ±20 unrest and supply budget and land before the battles. They never target Central Powers home soil. Both sides may dig. Recruiting is decided now but paid later, from the purse collected at the close, and the new formation still arrives when the fortnight closes.
2. **Marches and attacks, together.** Every move and attack is checked against the map from step 1. A formation has one order. Then the battles are fought.
3. **Supply, refit, victory.** Supply is traced again from the map after the marches. Income, refit, recruiting, and the grade of the fortnight come last. A depot or rail taken this fortnight does not feed or starve a battle that was already locked. It can drop a province under supply 30 for the next march. The chronicle says when a province drops below 30 and names the cause: crowded (its own garrison exceeds what the province can feed) or cut off (the network line to a friendly depot is broken).

### Conflict rules

- **One battle.** Every attack by one side against the same province is one battle and one die, including columns that were not next to each other in the order list. Two directions multiply strength by 1.12, three by 1.22, and four or more by 1.30. If **two or more** attacking provinces strike the same target and the defender has no friendly neighbor at the start of the turn, the attack is an encirclement: the defender loses an extra 18 percent, and the remnants cannot retreat. A neighbor that falls to a different battle this same fortnight is not a friendly exit for that purpose. The remnants simply cannot go there.
- **Rear guard.** A formation ordered to attack still leaves a rear guard at half defensive strength. The column attacks at full strength. Losses from both are taken off the same formation. A formation ordered to move has left, and does not defend.
- **Meeting engagement.** Attacks that cross the same border in both directions are one clash in the open. Forts and terrain do not apply. The side whose province id comes first is the nominal attacker, so the die can swing an even fight. Neither column enters the other's province. Both fall back. The chronicle calls it a meeting engagement.
- **Empty provinces and bounces.** An attack into a province with no garrison, and nobody else marching in, occupies it without a fight. If the other side is also marching into that empty province, both columns bounce and the controller does not change.
- **Vacating.** If the garrison moves away and nobody of that side marches in, the attack finds the province empty and takes it. The garrison arrives at its own destination.
- **Late reinforcements.** A move into a friendly province does not join a battle there. If the province holds, the column enters. If it falls, the column falls back.
- **Swaps.** Two friendly columns that exchange provinces pass on the road. Opposing columns that try to exchange provinces fight a meeting engagement instead, and both fall back.

The orders panel and Falkenhayn quote odds against the garrison as it stands. They do not know whether that garrison will march, dig, or meet the attack. The chronicle is the result.

## Economy, recruiting, and reinforcement

Each province yields manpower and industry at the end of the fortnight when its supply is at least 30. Unrest reduces the yield, and a province held by someone other than its 1914 owner yields half. Central Powers industry is then multiplied by 1.3. Russian manpower is multiplied by 1.12 and Russian industry by 0.55, and Russian income is scaled again by difficulty: 0.62 on Easy, 0.82 on Normal, and 1.18 on Hard. Hover or click manpower or industry in the top bar to see that yield for each province you hold. Industry also shows the Central Powers ×1.3. Reinforcing damaged armies costs 1 manpower per 4 strength. The Resources map lens shades each province by the same local yield, before the national multipliers. It does not print manpower or industry numbers on the map. Select a province to see that yield in the province panel. A note that a province is below supply 30 (`Supply 27 < 30`) appears when the pointer is on that province, not on its neighbors. During a drag the same line appears on the blocked target.

Recruiting spends that purse. A yard is a province you control, with supply of at least 60, that is either your depot or one of your own urban cities.

| Kind | Manpower | Industry | Arrives | Strength | Morale |
| --- | ---: | ---: | --- | ---: | ---: |
| Infantry corps | 6 | 3 | when this fortnight closes | 40 | 72 |
| Cavalry division | 4 | 2 | when this fortnight closes | 25 | 76 |
| Heavy artillery | 2 | 7 | in two fortnights | 25 | 74 |

Formations that did not attack, and that sit in supply of at least 50, refit automatically: up to 8 strength, at 1 manpower per 4 points. Morale recovers by 5 toward 80 even if the formation attacked.

## Victory

Eastern victory points are counted only while you hold the province.

| Objective | Points | On time for a Brilliant |
| --- | ---: | --- |
| Lemberg | 4 | by the fortnight of 13 June |
| Lublin | 2 | by the fortnight of 11 July |
| Rovno (Volhynia) | 3 | held by the fortnight of 27 June |

Nine points are available. A Brilliant outranks the point totals: it needs all three objectives on that schedule, and Kraków still yours. Otherwise, with Kraków held, 7 or more is a Decisive, 4 or more is a Victory, and 2 or more is a Marginal. Fewer than 2 is a draw. Kraków is the only home city. If it is Russian at the end of any fortnight, a Brilliant is no longer possible, even if you take it back. If Russia still holds it on 11 July, the campaign is a defeat.

Holding Lemberg, Lublin, and Rovno together ends the offensive early. On schedule, with Kraków held throughout, that is a Brilliant. Later, it is a Decisive.

Warsaw and Kielce carry no victory points. Warsaw matters for its Russian depot and Kielce for position on the Lublin road, but neither scores: do not spend fortnights there expecting ★ VP.

The end-of-campaign score always sits inside its grade's band — defeat −400…−101, draw −100…199, marginal 200…399, victory 400…599, decisive 600…899, brilliant 900…1300 — so a defeat can never outscore a draw. Within the band, score is the grade base plus 10 per victory point held, plus 15 per fortnight closed early, minus 1 per 5 Central Powers strength lost (capped at 90). The chronicle prints that arithmetic on the closing line. An idle campaign still ends as a draw, but at the bottom of the draw band: it earns no VP or speed bonus, and Stavka will usually take ground while you wait.

If Kraków falls, the HUD flags it and the chronicle logs `HOME CITY LOST` that same fortnight — not at the end. If Kraków is left thinly held (under about a corps), the HUD warns `Kraków is thinly held` before Russia can take it. Retake Kraków before 11 July or the campaign ends in defeat, whatever the eastern score says.

Lemberg fell on 22 June 1915, inside the fortnight of 13 June. Rovno did not fall in 1915. Kielce is the Russian shoulder and is not an objective. Teschen, where the Austro-Hungarian high command sat, is not a second home: it can be reached from Kielce through Katowice.

## Concentric attacks and combat

Two or more of your provinces attacking the same target in the same fortnight are one battle and one die. Their strength is added, then multiplied by 1.12 for two directions, 1.22 for three, and 1.30 for four or more—unless **any** prong launches from a province with attack supply below 60, in which case the flank multiplier does not apply and supply is pooled differently. Every prong loses the same fraction of its strength. On a win, the survivors of every prong enter.

If two or more prongs attack and the defender has no friendly neighbor left at the start of the turn, the attack is an encirclement: the defender loses an extra 18 percent, and the remnants cannot retreat.

Mass counts only where it can be fed. Strength sent into one assault from a single province beyond what that province can supply (its garrison capacity) fights at reduced weight — the excess counts at 30%. Your depot's bulk-ration floor likewise covers only the garrison the province can feed. Splitting the same strength across two or three launch provinces avoids the discount entirely, because each prong draws on its own supply. That is why the whole Kraków stack attacking Lemberg alone is weaker than it looks (about 0.8:1 at the opening), while a converging attack from Kraków, Stanislav and Bukovina is stronger.

A single attack uses the same combat, without the flank multiplier. Strength, morale, arm, terrain, forts, and supply all count, and a seeded die between 0.82 and 1.17 decides the margin. The attacker wins when attack times that die, divided by defense, is at least 1. Defense is counted as at least 8. An empty province is occupied without a fight, unless the other side is marching in too, in which case both bounce. Defenders who are not encircled retreat to the friendly neighbor with the most supply that is still friendly after this fortnight's other battles. Supply and forts used in the battle are the values after digging and before the marches.

Terrain defense is plains 1, forest 1.2, urban 1.18, marsh 1.35, and mountain 1.48. Each fort level adds 14 percent. Artillery is stronger on the attack and against forts, and slightly weaker in defense. Cavalry is better on the plains and worse in forest, marsh, and mountain. A defender cut off from its depots still fights, at 30 percent supply. An attacker in the same position fights at 15 percent.

A province below supply 30 also freezes its income and its refits, but it is not a death sentence. A formation there may fall back to a neighbouring friendly province with higher supply. The column straggles: it loses 12 percent of its strength and some morale on the march (never below fighting strength from straggling alone). Attacks still need supply 30, and moving sideways to an equally starved province is refused — the refusal names the cause (crowded or cut off) so you can tell a dispersal problem from a broken supply line.

## Stavka

Stavka is deterministic given the campaign seed: the same seed replays the same orders, but a different seed staffs a slightly different plan (seeded jitter on target choice, largest on Easy). Difficulty changes the Russian army, Russian income, and how boldly the staff attacks. The map and the opening controllers do not change.

| | Easy | Normal | Hard |
| --- | --- | --- | --- |
| Russian strength | ×0.84, morale −4 | as written | ×1.28, morale +3 |
| Odds to attack Central Powers soil | 1.55 | 1.28 | 1.08 |
| Attacks in a fortnight | 1 | 2 | 3 |
| Concentric prongs | never | up to 2 | up to 3 |

On Easy and Hard those strength and morale adjustments stay inside a floor of 10 strength, a ceiling of 100, and a morale band of 42 to 94. Retaking lost ground — a Russian province, or any eastern objective you now hold, Lemberg included — uses a lower bar: Easy 1.25, Normal 1.03, Hard 0.85. A pinch to retake may fire at that retake bar.

On the first fortnight the campaign seed picks Stavka's opening: on Easy, dig and raise troops or redeploy a reserve; on Normal, the classic dig, a redeploy, or a redeploy plus a probe attack; Hard is already in motion. After that, Easy shifts reserves only on even turns. A second prong is added only when one province is short of the odds. On Normal that pair must clear 1.45, and only to retake lost ground. Hard may pinch a Central Powers province at its ordinary odds. Once you hold Russian soil, attacks into a Central Powers province use a higher bar: Easy will not make them, Normal needs 2.35, and Hard needs 2.15 — with one exception below. Depots and objectives keep a garrison. On Hard a Russian depot keeps two formations, so Warsaw is not uncovered. A one-corps reserve depot may still march when some other province is already in contact. Rovno's corps can reach Lublin in that same fortnight.

A lone corps on a shoulder province that is neither depot nor objective — X Corps on Kielce is the case that matters — is not pinned forever. It marches toward the threatened fortress when it cannot hold its own ground alone (or when its province is quiet), and on Normal and Hard it may attack when the attack clears the bar. On Easy and Normal it never marches off a province the enemy can already hurt (threat at least 0.9) — neither to attack elsewhere nor as a reserve toward a threatened fortress — so a threatened Kielce stays on Kielce. (Its one reserve march that remains is from a quiet province, threat below 0.4.) Once you hold an eastern objective, reserves stage on the strongest Russian neighbour of that objective so the counterattack is already in place next fortnight.

Kraków is punishable when a single Russian neighbour can beat its garrison badly enough on its own — odds of at least 3.0 on Easy, 2.25 on Normal, 1.60 on Hard (an empty Kraków qualifies everywhere). That is a ratio, not a headcount: the weakest corps you can leave behind is 34 guns, which Kielce alone manages only ~0.54 against, Lublin ~0.90, Lemberg ~1.15 — nowhere near any bar. A punishable Kraków is treated as the cheapest win on the map, not as a fortress behind the breach rules: the bar drops to Easy 0.95, Normal 0.85, Hard 0.75 whatever Russian soil you hold, a pinch may join it, and it outranks every other target.

On Hard, a province the enemy can already hurt (their best neighbor is at least four-fifths of the defense) stands. Its garrison does not march off, and it may strike only the neighbor that threatens it. Stavka digs only where the fort can matter: the best enemy neighbor must be able to hurt the province (threat at least 0.95) but not simply take it this fortnight (threat below 1.30 on Easy, 1.45 on Normal, 1.60 on Hard), and no formation of the garrison may already be ordered to march or attack this fortnight — digging binds the whole garrison, so a province sending a prong (say, into Kraków) never digs instead. The fort only lands next fortnight, so digging a province that is falling anyway just prepares it for you. On Hard the dig still goes to the in-contact objective worth the most victory points, so Lemberg is entrenched before a weaker city. Stavka still reads only the opening map.

## The map on 2 May 1915

`owner` is the 1914 sovereign, used for occupation unrest. `controller` is who holds the ground when the offensive opens. Controllers live in `lib/data/definitions.ts`. The 1914 owners are forced in `OWNER_OVERRIDES` in `scripts/build-hoi4-theater.py`.

Mackensen’s German 11th Army and Archduke Joseph Ferdinand’s Austro-Hungarian 4th Army start in Kraków, with the Guard Corps and Mackensen’s heavy artillery. The 11th Army counter also stands for X Corps, XLI Reserve Corps, the Combined Corps, and Arz’s VI Corps. Radko Dimitriev’s Russian 3rd Army holds Lemberg, with XXI Corps and the army artillery. X Corps is on Kielce, XXIV Corps is at Lublin, and the III Caucasian Corps is the reserve at Rovno. Brusilov’s 8th Army is on Podolia. Borojević’s 3rd Army is in Carpathian Ruthenia. Cavalry Corps Hauer screens Stanislav, and Group Pflanzer-Baltin holds Bukovina. The German 8th and 9th Armies, Woyrsch, Thorn, and Danzig are a holding front opposite the Russian 1st, 2nd, and 10th Armies, the Grenadier Corps at Warsaw, and the Kovno garrison.

Kraków, Königsberg, and Lemberg are Central Powers depots. Warsaw and Rovno are Russian depots. A depot feeds only its own faction, and only while that faction controls it. Lemberg’s depot stays Austro-Hungarian, so it does not feed Russia; recapture turns that railhead back on. Because Lemberg starts Russian, the Carpathian flank is railed Kraków–Stanislav–Bukovina.

Lemberg’s owner is Austro-Hungarian and its controller is Russian. Russia held the city from 3 September 1914 until 22 June 1915, and unrest there has already risen. Katowice stays German. Bukovina stays Austro-Hungarian: Austrian troops had retaken it on 17 February 1915 and held it into 1916.

Two places are drawn off the historical front, on purpose. Przemyśl was Russian from 22 March until 3 June 1915, but it is an alias inside Kraków, with Gorlice, Tarnów, and Rzeszów. The polygon cannot be split, and Kraków stays the Central Powers base. Stanislav starts Austro-Hungarian and Central Powers-held. Historically the Russians held it from 4 March until 8 June 1915.
