import { attackerPower, defenderPower } from "@/lib/engine/combat"
import { fightingUnits, formationStrength, independentFormations } from "@/lib/engine/echelon"
import { canAfford, FORTIFY_IP_COST, RECRUIT, recruitmentYard, spendable } from "@/lib/engine/economy"
import { attackerSupplyFromProvince, defenderSupplyInProvince } from "@/lib/engine/supply"
import { combinedEngagementOdds, findProvince } from "@/lib/engine/turn"
import { scenarioSpec } from "@/lib/data/objectives"
import { makeRng } from "@/lib/rng"
import type {
  Difficulty,
  GameState,
  GMTurn,
  PlayerOrder,
  Proposal,
  Province,
  Unit,
  UnitKind,
} from "@/lib/types"

/** Odds before the d6. Quiet-front attacks into Central Powers soil use these. */
export const STAVKA_THRESHOLD: Record<Difficulty, number> = {
  easy: 1.55,
  normal: 1.28,
  hard: 1.08,
}

const ATTACK_CAP: Record<Difficulty, number> = {
  easy: 1,
  normal: 2,
  hard: 3,
}

/**
 * Once the Central Powers own a Russian province, Stavka seals that breach
 * instead of opening a second front into Galicia or Silesia.
 * Hard still raids home soil, but only at a higher bar than a field battle.
 */
const HOME_WHILE_BREACH: Record<Difficulty, number> = {
  easy: Number.POSITIVE_INFINITY,
  normal: 2.35,
  hard: 2.15,
}

/**
 * Retaking a lost Russian-owned objective is worth a worse battle than
 * opening fresh ground, and Hard will fight it below even odds. The floor
 * keeps Easy from feeding corps into hopeless retakes.
 */
const RETAKE_DISCOUNT: Record<Difficulty, number> = {
  easy: 0.3,
  normal: 0.25,
  hard: 0.28,
}
const RETAKE_FLOOR: Record<Difficulty, number> = {
  easy: 1.15,
  normal: 1.0,
  hard: 0.85,
}

/**
 * A home city whose garrison cannot stop even one neighbouring corps is
 * not a fortress to respect while the breach is sealed — it is the
 * cheapest win on the map. The breach bar above never applies to it.
 * "Token" is a ratio, not a headcount: the weakest Kraków formation left
 * behind is 34 strength, so a fixed-strength trigger can never fire.
 * The trigger is the best single-prong odds any Russian neighbour can
 * achieve; Easy needs a rout, Normal a clear mismatch, Hard merely a
 * winning fight. An empty city has infinite odds and always qualifies.
 */
const TOKEN_HOME_THRESHOLD: Record<Difficulty, number> = {
  easy: 0.95,
  normal: 0.85,
  hard: 0.75,
}
const PUNISH_ALONE_RATIO: Record<Difficulty, number> = {
  easy: 3.0,
  normal: 2.25,
  hard: 1.6,
}

/**
 * Fortify lands next fortnight, so digging in a province the enemy can
 * already take (threat ratio at or past the ceiling) mostly buys a fort
 * for the other side. Stavka digs only in the band it can plausibly hold.
 */
const FORTIFY_CEILING: Record<Difficulty, number> = {
  easy: 1.3,
  normal: 1.45,
  hard: 1.6,
}

/** Seeded score jitter: same campaign seed replays identically, different seeds staff differently. */
const SCORE_JITTER: Record<Difficulty, number> = {
  easy: 18,
  normal: 10,
  hard: 4,
}

export const DIPLOMACY = [
  "Dimitriev asked to fall back to the San. Ivanov refused. The 3rd Army will stand at Lemberg.",
  "Ivanov asks for shells. The yards at Warsaw and Rovno answer with men before guns.",
  "The Grand Duke will not uncover Warsaw to feed the breakthrough. Garrisons stay on the fortresses.",
  "Our agents put Mackensen's army in Galicia, brought from the west. Stavka doubts the Germans can spare another.",
  "Bucharest stays neutral. Brusilov's 8th Army keeps the Dniester without a new front.",
  "Alekseev would rather lose a field than a corps. Empty ground is a gift he means to take back.",
]

/**
 * Russian orders are locked from the map as the fortnight opens.
 * `orders` is accepted so callers can pass the player's list, and ignored:
 * Stavka must not read it.
 */
export function stavkaTurn(state: GameState, orders: PlayerOrder[] = []): GMTurn {
  void orders
  const difficulty = state.difficulty ?? "normal"
  const proposals: Proposal[] = []
  const used = new Set<string>()
  // Seeded opening variation: the same campaign seed always replays the
  // same orders, but a different seed staffs a different first fortnight
  // (classic dig, reserve redeploy, or a probe) instead of one script.
  let allowAttacks = true
  let allowReserves = true
  if (state.turn === 0 && difficulty === "easy") {
    allowAttacks = false
    allowReserves = seededRng(state, 0x51a7)() < 0.5
  } else if (state.turn === 0 && difficulty === "normal") {
    const roll = seededRng(state, 0x51a7)()
    allowAttacks = roll >= 0.66
    allowReserves = roll >= 0.33
  }
  const attacks = allowAttacks ? planAttacks(state, difficulty, used) : []
  proposals.push(...attacks)
  if (allowReserves && (difficulty !== "easy" || state.turn % 2 === 0)) {
    proposals.push(...planReserveMoves(state, difficulty, used))
  }
  const fortify = planFortify(state, used)
  if (fortify) proposals.push(fortify)
  const attacking = new Set(
    attacks.flatMap((proposal) => (proposal.type === "attack" ? proposal.units : [])),
  )
  const recruit = planRecruit(state, attacking)
  if (recruit) proposals.push(recruit)

  return {
    narration: narrateStavka(state, proposals),
    proposals,
    events: reactiveEvents(state),
    diplomacy: [DIPLOMACY[state.turn % DIPLOMACY.length]],
  }
}

function planAttacks(
  state: GameState,
  difficulty: Difficulty,
  used: Set<string>,
): Proposal[] {
  const breach = centralHoldsRussianSoil(state)
  const candidates: { score: number; from: string; target: string; units: string[] }[] = []
  for (const province of russianProvinces(state)) {
    if (province.supply < 30) continue
    const units = garrisonUnits(province).filter((unit) => !used.has(unit.id))
    const spare = spareUnits(state, province, units)
    for (const neighborId of [...province.neighbors].sort()) {
      const target = findProvince(state, neighborId)
      if (!target || target.controller !== "central") continue
      // A Hard front that is already in contact does not wander off to a softer
      // neighbor. It may strike only the column that threatens it.
      if (holdsTheFront(state, province) && neighborId !== primaryThreatNeighbor(state, province)) {
        continue
      }
      const threshold = attackThreshold(state, difficulty, breach, target)
      if (!Number.isFinite(threshold)) continue
      // A lone shoulder corps (Kielce's X Corps) is the garrison of a
      // non-objective province: on Normal/Hard it may march off when the
      // attack itself clears the bar, and on any difficulty it may take an
      // empty or punishable home city. Depots and victory cities keep a man.
      let pool = spare
      if (!pool.length) {
        if (!canEmptyShoulder(state, province) || !loneAttackAllowed(state, difficulty, province, target)) continue
        pool = [...units].sort((a, b) => b.strength - a.strength || a.id.localeCompare(b.id))
      }
      const chosen = committedProng(pool, province, target, threshold)
      if (!chosen.length) continue
      candidates.push({
        score: targetScore(state, difficulty, target, chosen, province) + scoreJitter(state, difficulty, province.id, target.id),
        from: province.id,
        target: target.id,
        units: chosen.map((unit) => unit.id),
      })
    }
  }
  candidates.sort(
    (a, b) => b.score - a.score || a.target.localeCompare(b.target) || a.from.localeCompare(b.from),
  )
  const takenFrom = new Set<string>()
  const attacks: Proposal[] = []
  const cap = ATTACK_CAP[difficulty]
  const maxProngs = difficulty === "hard" ? 3 : difficulty === "easy" ? 1 : 2

  const free = () =>
    candidates.filter(
      (candidate) => !takenFrom.has(candidate.from) && candidate.units.every((id) => !used.has(id)),
    )

  const operation = (allowPartner: boolean) => {
    const pool = free()
    for (const primary of pool) {
      const target = findProvince(state, primary.target)
      if (!target) continue
      const threshold = attackThreshold(state, difficulty, breach, target)
      const alone = prongRatio(state, [primary])
      if (!allowPartner) {
        if (alone >= threshold) return [primary]
        continue
      }
      if (alone >= threshold) continue
      const prongs = [primary]
      const mayPinch =
        isRetakeTarget(state, target) || difficulty === "hard" || isPunishableHome(state, difficulty, target)
      while (mayPinch && prongs.length < maxProngs && attacks.length + prongs.length < cap) {
        if (prongRatio(state, prongs) >= threshold) break
        const current = prongRatio(state, prongs)
        const partner = pool
          .filter(
            (candidate) =>
              candidate.target === primary.target &&
              !prongs.some((prong) => prong.from === candidate.from),
          )
          .map((candidate) => ({
            candidate,
            ratio: prongRatio(state, [...prongs, candidate]),
          }))
          .filter((item) => item.ratio > current)
          .sort((a, b) => b.ratio - a.ratio || a.candidate.from.localeCompare(b.candidate.from))[0]
        if (!partner) break
        prongs.push(partner.candidate)
      }
      // A retake (or a token-held home city) may pinch at its own bar;
      // fresh ground on Normal still has to clear 1.45 combined.
      const pinchBar =
        isRetakeTarget(state, target) || isPunishableHome(state, difficulty, target)
          ? threshold
          : difficulty === "hard"
            ? threshold
            : Math.max(threshold, 1.45)
      if (prongs.length > 1 && prongRatio(state, prongs) >= pinchBar) return prongs
    }
    return null
  }

  while (attacks.length < cap) {
    const picked = operation(false) ?? operation(true)
    if (!picked) break
    for (const prong of picked) {
      attacks.push({
        type: "attack",
        from: prong.from,
        target: prong.target,
        units: prong.units,
      })
      takenFrom.add(prong.from)
      for (const id of prong.units) used.add(id)
    }
  }
  return attacks
}

function prongRatio(
  state: GameState,
  prongs: { from: string; target: string; units: string[] }[],
): number {
  const preview = combinedEngagementOdds(
    state,
    prongs[0].target,
    prongs.map((prong) => ({ fromId: prong.from, unitIds: prong.units })),
  )
  if (!preview) return 0
  return preview.ratio
}

/** Every spare formation, so a weak neighbor can still join a concentric attack. */
function committedProng(spare: Unit[], from: Province, target: Province, threshold: number): Unit[] {
  const enough = enoughToAttack(spare, from, target, threshold)
  if (enough.length) return enough
  return [...spare].sort((a, b) => b.strength - a.strength || a.id.localeCompare(b.id))
}

function enoughToAttack(
  spare: Unit[],
  from: Province,
  target: Province,
  threshold: number,
): Unit[] {
  const sorted = [...spare].sort((a, b) => b.strength - a.strength || a.id.localeCompare(b.id))
  const chosen: Unit[] = []
  for (const unit of sorted) {
    chosen.push(unit)
    if (odds(chosen, from, target) >= threshold) return chosen
  }
  return []
}

function attackThreshold(
  state: GameState,
  difficulty: Difficulty,
  breach: boolean,
  target: Province,
): number {
  if (isPunishableHome(state, difficulty, target)) return TOKEN_HOME_THRESHOLD[difficulty]
  if (target.owner === "central" && !isEasternObjective(state, target.id)) {
    return breach ? HOME_WHILE_BREACH[difficulty] : STAVKA_THRESHOLD[difficulty]
  }
  return Math.max(
    RETAKE_FLOOR[difficulty],
    STAVKA_THRESHOLD[difficulty] - RETAKE_DISCOUNT[difficulty],
  )
}

function isEasternObjective(state: GameState, id: string): boolean {
  return scenarioSpec(state.scenario).objectives.some(
    (objective) => objective.id === id && objective.side === "eastern",
  )
}

/**
 * Ground Stavka wants back: Russian soil, plus any eastern objective the
 * Central Powers now hold (Lemberg is central-owned but was Russian-held
 * and is the prize — losing it is a lost objective, not fresh ground).
 */
function isRetakeTarget(state: GameState, target: Province): boolean {
  return target.owner === "russia" || isEasternObjective(state, target.id)
}

/**
 * Best odds a single Russian neighbour can achieve against this target,
 * using the units it could actually send (spares, or its whole garrison
 * for a shoulder corps). Infinity against an empty province.
 */
function bestAloneRatio(state: GameState, target: Province): number {
  let best = 0
  for (const neighborId of target.neighbors) {
    const neighbor = findProvince(state, neighborId)
    if (!neighbor || neighbor.controller !== "russia" || neighbor.supply < 30) continue
    const units = garrisonUnits(neighbor)
    let pool = spareUnits(state, neighbor, units)
    if (!pool.length && canEmptyShoulder(state, neighbor)) pool = units
    if (!pool.length) continue
    best = Math.max(best, odds(pool, neighbor, target))
  }
  return best
}

/**
 * The home city is punishable when one neighbour alone achieves the
 * difficulty's punish ratio against it. Ratio-based, so a 34-strength
 * weakest-formation garrison counts exactly as the odds say it should:
 * at the opening Kielce alone is ~0.54 against that garrison, Lublin
 * ~0.90, Lemberg ~1.15 — below every bar (Hard 1.60). Only a genuinely
 * naked city (empty, or a full-strength neighbour army facing a token)
 * is punished, and on Easy/Normal that takes a rout.
 */
function isPunishableHome(state: GameState, difficulty: Difficulty, target: Province): boolean {
  const home = scenarioSpec(state.scenario).objectives.some(
    (objective) => objective.id === target.id && objective.side === "home",
  )
  if (!home || target.controller !== "central") return false
  return bestAloneRatio(state, target) >= PUNISH_ALONE_RATIO[difficulty]
}

/** Non-depot, non-objective provinces may be emptied by a march or attack. */
function canEmptyShoulder(state: GameState, province: Province): boolean {
  return province.depot !== "russia" && !isVictoryCity(state, province.id)
}

function loneAttackAllowed(
  state: GameState,
  difficulty: Difficulty,
  province: Province,
  target: Province,
): boolean {
  // Hard accepts the risk. On Easy/Normal a lone corps never abandons a
  // province the enemy can already hurt to go chasing a battle elsewhere —
  // Kielce under a 90-strength threat stays on Kielce.
  if (difficulty !== "hard" && threatRatio(state, province) >= 0.9) return false
  if (difficulty !== "easy") return true
  if (!target.units.some((unit) => unit.faction === "central")) return true
  return isPunishableHome(state, difficulty, target)
}

function seededRng(state: GameState, salt: number): () => number {
  const seed = (state.seed ?? 19150502) >>> 0
  return makeRng((seed ^ Math.imul(state.turn + 1, 0x9e3779b1) ^ salt) >>> 0)
}

function scoreJitter(
  state: GameState,
  difficulty: Difficulty,
  from: string,
  target: string,
): number {
  let hash = 0x51a7
  for (const ch of `${from}>${target}`) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) | 0
  const roll = seededRng(state, hash >>> 0)()
  return (roll - 0.5) * 2 * SCORE_JITTER[difficulty]
}

function centralHoldsRussianSoil(state: GameState): boolean {
  return state.provinces.some(
    (province) => province.owner === "russia" && province.controller === "central",
  )
}

/**
 * Friendly province next to a lost objective where the counterattack will
 * stage. The strongest Russian neighbour wins, so the retaking prong is
 * already in place next fortnight instead of wandering toward a city the
 * enemy now holds.
 */
function counterattackStaging(state: GameState): Province | null {
  const lost = state.provinces
    .filter(
      (province) => province.controller === "central" && isEasternObjective(state, province.id),
    )
    .sort((a, b) => objectiveVp(state, b.id) - objectiveVp(state, a.id) || a.id.localeCompare(b.id))
  for (const objective of lost) {
    const staging = objective.neighbors
      .map((id) => findProvince(state, id))
      .filter(
        (province): province is Province =>
          !!province && province.controller === "russia" && province.supply >= 30,
      )
      .map((province) => ({
        province,
        strength: province.units
          .filter((unit) => unit.faction === "russia")
          .reduce((sum, unit) => sum + unit.strength, 0),
      }))
      .sort((a, b) => b.strength - a.strength || a.province.id.localeCompare(b.province.id))[0]
    if (staging) return staging.province
  }
  return null
}

function planReserveMoves(
  state: GameState,
  difficulty: Difficulty,
  used: Set<string>,
): Proposal[] {
  const goal = counterattackStaging(state) ?? mostThreatened(state)
  if (!goal) return []
  const cap = difficulty === "easy" ? 1 : difficulty === "hard" ? 3 : 2
  const movers: { id: string; from: string; step: string; distance: number }[] = []
  for (const province of russianProvinces(state)) {
    if (province.supply < 30 || province.id === goal.id) continue
    // The garrison of a Hard province the enemy can already take stays put.
    // Reserves still march. The front does not empty itself the same fortnight.
    if (holdsTheFront(state, province)) continue
    const step = stepToward(state, province.id, goal.id)
    if (!step) continue
    const units = garrisonUnits(province).filter((unit) => !used.has(unit.id))
    let spare = spareUnits(state, province, units)
    if (!spare.length && canEmptyShoulder(state, province)) {
      // A lone shoulder corps marches as a reserve when its province is
      // quiet — never out of the middle band where it is the only thing
      // keeping the province Russian. On Hard it also marches when it
      // cannot hold its own ground anyway; on Easy/Normal a threatened
      // sole garrison stays put, exactly as the lone-attack guard treats
      // it — marching to Lublin must not abandon a threatened Kielce.
      const threat = threatRatio(state, province)
      if (threat < 0.4 || (difficulty === "hard" && threat >= 0.9)) spare = units
    }
    if (!spare.length) continue
    const unit = [...spare].sort((a, b) => a.strength - b.strength || a.id.localeCompare(b.id))[0]
    movers.push({
      id: unit.id,
      from: province.id,
      step,
      distance: distance(state, province.id, goal.id),
    })
  }
  movers.sort((a, b) => a.distance - b.distance || a.from.localeCompare(b.from))
  const moves: Proposal[] = []
  for (const mover of movers) {
    if (moves.length >= cap) break
    if (used.has(mover.id)) continue
    moves.push({ type: "move", unit: mover.id, to: mover.step })
    used.add(mover.id)
  }
  return moves
}

function planFortify(state: GameState, used: Set<string>): Proposal | null {
  const purse = state.treasury.russia
  if (purse.ip < FORTIFY_IP_COST) return null
  const difficulty = state.difficulty ?? "normal"
  const ceiling = FORTIFY_CEILING[difficulty]
  const threatened = [...russianProvinces(state)]
    .filter((province) => isVictoryCity(state, province.id) || province.depot === "russia")
    .filter(
      (province) => province.fort + (province.fortPending ?? 0) < 3 && province.supply >= 40,
    )
    // Fortifying binds the whole garrison for the fortnight, so a province
    // any of whose formations already attack or march this turn cannot dig
    // — the engine would cancel that formation's own order (e.g. a prong
    // into Kraków) in favour of the shovels.
    .filter((province) => {
      const garrison = garrisonUnits(province)
      return garrison.length > 0 && garrison.every((unit) => !used.has(unit.id))
    })
    // Digging binds the garrison and the fort lands next fortnight: only
    // dig where the enemy can hurt us but cannot simply take the province
    // this fortnight (threat at or past the ceiling means it is falling).
    .filter((province) => {
      const threat = threatRatio(state, province)
      return threat >= 0.95 && threat < ceiling
    })
    .sort((a, b) => compareFortify(state, a, b))
  const province = threatened[0]
  if (!province) return null
  return { type: "fortify", province: province.id }
}

function planRecruit(state: GameState, attacking: Set<string>): Proposal | null {
  const purse = spendable(state, "russia", attacking)
  const kind: UnitKind = purse.ip >= RECRUIT.artillery.ip && purse.mp >= RECRUIT.artillery.mp && (state.difficulty === "hard")
    ? "artillery"
    : "infantry"
  if (!canAfford(purse, kind)) return null
  const goal = mostThreatened(state)
  const yards = state.provinces
    .filter((province) => recruitmentYard(province, "russia"))
    .filter((province) => !state.queue.some((job) => job.provinceId === province.id && job.faction === "russia"))
    .sort((a, b) => {
      // A corps is not stood up in a city the enemy is already touching.
      const exposed = Number(bordersEnemy(state, a)) - Number(bordersEnemy(state, b))
      if (exposed) return exposed
      const da = goal ? distance(state, a.id, goal.id) : 0
      const db = goal ? distance(state, b.id, goal.id) : 0
      return da - db || a.id.localeCompare(b.id)
    })
  const yard = yards[0]
  if (!yard) return null
  return { type: "recruit", faction: "russia", province: yard.id, kind }
}

const PRONG_WORDS: Record<number, string> = { 3: "three", 4: "four" }

/** Offline Chronicle. Exported so tests can assert the attack sentence without running the planner. */
export function narrateStavka(state: GameState, proposals: Proposal[]): string {
  const opening = `On ${state.date} Stavka locks its orders from the map as the fortnight opens. The Central Powers' arrows are not on that map.`
  const prongsByTarget = new Map<string, number>()
  for (const proposal of proposals) {
    if (proposal.type !== "attack") continue
    prongsByTarget.set(proposal.target, (prongsByTarget.get(proposal.target) ?? 0) + 1)
  }
  const targets = [...prongsByTarget.entries()]
    .map(([id, count]) => {
      const name = findProvince(state, id)?.name
      return name ? { name, count } : undefined
    })
    .filter((target): target is { name: string; count: number } => !!target)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))

  const clauses: string[] = []
  const singles: string[] = []
  for (const target of targets) {
    if (target.count >= 3) {
      const sides = target.count >= 5 ? "all" : (PRONG_WORDS[target.count] ?? "all")
      clauses.push(`closes on ${target.name} from ${sides} sides`)
    } else if (target.count === 2) {
      clauses.push(`attacks ${target.name} from two sides`)
    } else {
      singles.push(target.name)
    }
  }
  if (singles.length) clauses.push(`strikes at ${list(singles)}`)

  const recruit = proposals.find((proposal) => proposal.type === "recruit")
  const raising =
    recruit && recruit.type === "recruit"
      ? ` The yards at ${findProvince(state, recruit.province)?.name ?? "the depot"} start another formation.`
      : ""
  const attackSentence =
    clauses.length === 0
      ? ""
      : clauses.length === 1
        ? `Stavka ${clauses[0]}.`
        : clauses.length === 2
          ? `Stavka ${clauses[0]} and ${clauses[1]}.`
          : `Stavka ${clauses.slice(0, -1).join(", ")}, and ${clauses[clauses.length - 1]}.`
  const second = !clauses.length
    ? `Stavka declines a general offensive and shifts reserves toward the threatened fortresses.${raising}`
    : `${attackSentence} Garrisons stay behind, and the dice still belong to the engine.${raising}`
  return `${opening}\n\n${second}`
}

function reactiveEvents(state: GameState): GMTurn["events"] {
  const restless = [...state.provinces]
    .filter((province) => province.controller !== province.owner && province.unrest >= 55)
    .sort((a, b) => b.unrest - a.unrest || a.id.localeCompare(b.id))[0]
  if (!restless) return []
  return [{ type: "partisans", province: restless.id, note: "The occupation is not quiet." }]
}

/**
 * Hard only. The enemy already has the strength to take this province, so it
 * is the fortnight's likely fight. Stavka reads the map, not the player's orders.
 */
function holdsTheFront(state: GameState, province: Province): boolean {
  // Below 1 the enemy is not yet through, but a column that can still hurt the
  // garrison will be back next fortnight. Hard does not treat that as a quiet front.
  return state.difficulty === "hard" && threatRatio(state, province) >= 0.8
}

/** The Central Powers neighbor whose column bears on this province most heavily. */
function primaryThreatNeighbor(state: GameState, province: Province): string | null {
  let bestId: string | null = null
  let best = 0
  for (const neighborId of [...province.neighbors].sort()) {
    const neighbor = findProvince(state, neighborId)
    if (!neighbor || neighbor.controller !== "central") continue
    const enemy = neighbor.units.filter((unit) => unit.faction === "central")
    const power = attackerPower(enemy, attackerSupplyFromProvince(neighbor), province.terrain, province.fort)
    if (power > best) {
      best = power
      bestId = neighborId
    }
  }
  return bestId
}

function objectiveVp(state: GameState, id: string): number {
  return scenarioSpec(state.scenario).objectives.find((item) => item.id === id)?.vp ?? 0
}

/**
 * On Hard, dig the prize that is already in contact before a weaker city that
 * merely has a worse local ratio. Other difficulties keep the old threat sort.
 */
function compareFortify(state: GameState, a: Province, b: Province): number {
  if (state.difficulty === "hard") {
    const contact = Number(holdsTheFront(state, b)) - Number(holdsTheFront(state, a))
    if (contact) return contact
    const value = objectiveVp(state, b.id) - objectiveVp(state, a.id)
    if (value) return value
  }
  return threatRatio(state, b) - threatRatio(state, a) || a.id.localeCompare(b.id)
}

function bordersEnemy(state: GameState, province: Province): boolean {
  return province.neighbors.some((id) => findProvince(state, id)?.controller === "central")
}

function russianProvinces(state: GameState): Province[] {
  return state.provinces
    .filter((province) => province.controller === "russia")
    .sort((a, b) => a.id.localeCompare(b.id))
}

function garrisonUnits(province: Province): Unit[] {
  return independentFormations(province.units.filter((unit) => unit.faction === "russia"))
}

/**
 * Hard depots keep two formations, so Warsaw is not uncovered.
 * A one-corps reserve depot may march when some other province is already in
 * contact. Rovno's corps can reach Lublin in the same fortnight.
 */
function hardDepotKeep(state: GameState, province: Province, units: Unit[]): number {
  if (holdsTheFront(state, province)) return 2
  const front = state.provinces.some(
    (item) => item.id !== province.id && item.controller === "russia" && holdsTheFront(state, item),
  )
  if (front && units.length <= 1) return 0
  return 2
}

function spareUnits(state: GameState, province: Province, units: Unit[]): Unit[] {
  const keep =
    mustKeepGarrison(state, province)
      ? province.depot === "russia" && state.difficulty === "hard"
        ? hardDepotKeep(state, province, units)
        : 1
      : 0
  if (units.length <= keep) return []
  const sorted = [...units].sort(
    (a, b) => formationStrength(province.units, b) - formationStrength(province.units, a) || a.id.localeCompare(b.id),
  )
  return sorted.slice(0, units.length - keep)
}

function mustKeepGarrison(state: GameState, province: Province): boolean {
  if (province.depot === "russia") return true
  if (isVictoryCity(state, province.id)) return true
  return province.neighbors.some((id) => findProvince(state, id)?.controller === "central")
}

function isVictoryCity(state: GameState, id: string): boolean {
  return scenarioSpec(state.scenario).objectives.some((objective) => objective.id === id)
}

function odds(attackers: Unit[], from: Province, target: Province): number {
  const attackBodies = fightingUnits(from.units, attackers)
  const defenseBodies = fightingUnits(target.units.filter((unit) => unit.faction === target.controller))
  if (!defenseBodies.length) return Number.POSITIVE_INFINITY
  const attack = attackerPower(attackBodies, attackerSupplyFromProvince(from), target.terrain, target.fort)
  const defense = defenderPower(
    defenseBodies,
    defenderSupplyInProvince(target),
    target.terrain,
    target.fort,
  )
  return attack / Math.max(8, defense)
}

function targetScore(
  state: GameState,
  difficulty: Difficulty,
  target: Province,
  attackers: Unit[],
  from: Province,
): number {
  const spec = scenarioSpec(state.scenario)
  const breach = centralHoldsRussianSoil(state)
  const home = spec.objectives.find((item) => item.id === target.id && item.side === "home")
  const retake = isRetakeTarget(state, target)
  let score = Math.min(odds(attackers, from, target), 4) * 5
  if (retake) score += 80
  if (home && isPunishableHome(state, difficulty, target)) score += 250
  else if (home && !breach) score += 40 + home.vp * 20
  else if (home) score += 8
  if (target.depot === "central" && !breach) score += 30
  if (!target.units.some((unit) => unit.faction === "central")) score += retake ? 30 : 8
  const objective = spec.objectives.find((item) => item.id === target.id && item.side === "eastern")
  if (objective && retake) score += objective.vp * 12
  return score
}

function threatRatio(state: GameState, province: Province): number {
  let threat = 0
  for (const neighborId of province.neighbors) {
    const neighbor = findProvince(state, neighborId)
    if (!neighbor || neighbor.controller !== "central") continue
    const enemy = neighbor.units.filter((unit) => unit.faction === "central")
    threat = Math.max(
      threat,
      attackerPower(enemy, attackerSupplyFromProvince(neighbor), province.terrain, province.fort),
    )
  }
  const defense = defenderPower(
    garrisonUnits(province),
    defenderSupplyInProvince(province),
    province.terrain,
    province.fort,
  )
  if (threat <= 0) return 0
  return threat / Math.max(8, defense)
}

function mostThreatened(state: GameState): Province | null {
  const cities = state.provinces
    .filter((province) => province.controller === "russia" && isVictoryCity(state, province.id))
    .sort((a, b) => threatRatio(state, b) - threatRatio(state, a) || a.id.localeCompare(b.id))
  if (cities.length && threatRatio(state, cities[0]) > 0) return cities[0]
  const depots = state.provinces
    .filter((province) => province.controller === "russia" && province.depot === "russia")
    .sort((a, b) => a.id.localeCompare(b.id))
  return cities[0] ?? depots[0] ?? null
}

function stepToward(state: GameState, fromId: string, goalId: string): string | null {
  const next = new Map<string, string | null>()
  const queue = [goalId]
  next.set(goalId, null)
  while (queue.length) {
    const id = queue.shift()!
    const province = findProvince(state, id)
    if (!province) continue
    for (const neighborId of [...province.neighbors].sort()) {
      if (next.has(neighborId)) continue
      const neighbor = findProvince(state, neighborId)
      if (!neighbor || neighbor.controller !== "russia") continue
      next.set(neighborId, id)
      queue.push(neighborId)
    }
  }
  return next.get(fromId) ?? null
}

function distance(state: GameState, fromId: string, goalId: string): number {
  if (fromId === goalId) return 0
  const seen = new Set<string>([fromId])
  let edge = [fromId]
  let steps = 0
  while (edge.length) {
    steps += 1
    const next: string[] = []
    for (const id of edge) {
      const province = findProvince(state, id)
      if (!province) continue
      for (const neighborId of province.neighbors) {
        if (seen.has(neighborId)) continue
        if (neighborId === goalId) return steps
        const neighbor = findProvince(state, neighborId)
        if (!neighbor || neighbor.controller !== "russia") continue
        seen.add(neighborId)
        next.push(neighborId)
      }
    }
    edge = next
  }
  return 99
}

function list(names: string[]): string {
  const unique = [...new Set(names)]
  if (unique.length === 1) return unique[0]
  if (unique.length === 2) return `${unique[0]} and ${unique[1]}`
  return `${unique.slice(0, -1).join(", ")}, and ${unique[unique.length - 1]}`
}
