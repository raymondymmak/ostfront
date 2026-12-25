import { applySupply } from "@/lib/data/scenario"
import {
  addPurse,
  FORTIFY_IP_COST,
  projectIncome,
  RECRUIT,
  recruitmentYard,
  refund,
  reinforceFaction,
  pay,
  canAfford,
} from "@/lib/engine/economy"
import {
  decideFortnight,
  describeScore,
  gradeLabel,
  homeCityWarnings,
  noteCaptures,
} from "@/lib/engine/victory"
import { assaultAttackPower, prongsFromIds } from "@/lib/engine/assault"
import { defenderPower } from "@/lib/engine/combat"
import {
  fightingUnits,
  independentFormations,
  partyOf,
  standingUnits,
} from "@/lib/engine/echelon"
import { resolveManeuvers } from "@/lib/engine/simultaneous"
import {
  decaySupplyModifier,
  defenderSupplyInProvince,
  describeSupplyProblem,
  FALLBACK_MORALE_COST,
  fallbackAttritionLoss,
} from "@/lib/engine/supply"
import { clamp, FACTION_LABEL, scenarioDate, signed } from "@/lib/format"
import { fixedRollRng, makeRng, rollD6 } from "@/lib/rng"
import type {
  AttackProposal,
  ControlChange,
  EventResolution,
  Faction,
  FortifyProposal,
  GameEvent,
  GameState,
  GMTurn,
  CancelRecruitProposal,
  ModifyProposal,
  MoveProposal,
  Proposal,
  Province,
  RecruitProposal,
  Resolution,
  TurnRecord,
  Unit,
  UnitKind,
} from "@/lib/types"

export type ResolveOptions = {
  rng?: () => number
  notes?: string[]
  gmSource?: "mock" | "llm"
  warning?: string
  gmDebug?: string
}

const MODIFY_LIMIT = 20

export function resolveTurn(
  input: GameState,
  gm: GMTurn,
  options: ResolveOptions = {},
): { state: GameState; record: TurnRecord } {
  if (input.result) {
    return {
      state: structuredClone(input),
      record: decidedRecord(input, "The campaign is already decided."),
    }
  }
  const state = structuredClone(input)
  const beforeControl = new Map(
    state.provinces.map((province) => [province.id, province.controller]),
  )
  const beforeSupply = new Map(
    state.provinces.map((province) => [province.id, province.supply]),
  )

  for (const province of state.provinces) {
    province.supplyModifier = decaySupplyModifier(province.supplyModifier)
  }

  const logistics: string[] = []
  for (const province of state.provinces) {
    const pending = province.fortPending ?? 0
    if (pending <= 0) continue
    const before = province.fort
    province.fort = clamp(province.fort + pending, 0, 3)
    province.fortPending = 0
    if (province.fort > before) {
      logistics.push(
        `${province.name} completes entrenchments begun last fortnight. Fortification level is now ${province.fort}.`,
      )
    }
  }

  const capacityNotes = applySupply(state)
  for (const note of capacityNotes) {
    logistics.push(
      `${note.name}: ${note.garrisonStrength} strength exceeds supply capacity ${note.capacity}. Effective supply ${note.effectiveSupply} (network ${note.baseSupply}).`,
    )
  }

  const rng = options.rng ?? makeRng((state.seed ?? 19150502) + state.turn * 9973)
  const usedUnits = new Set<string>()
  const fortified = new Set<string>()
  const spent = {
    unrest: new Map<string, number>(),
    supply: new Map<string, number>(),
  }
  const resolutions: Resolution[] = []
  const attacked = new Set<string>()
  const fallbackExhausted = new Set<string>()

  const digging = gm.proposals
    .filter((proposal): proposal is FortifyProposal => proposal.type === "fortify")
    .sort((a, b) => a.province.localeCompare(b.province))
  for (const proposal of digging) {
    resolutions.push(applyFortify(state, proposal, fortified, usedUnits))
  }

  const shocks = gm.proposals
    .filter((proposal): proposal is ModifyProposal => proposal.type === "modify")
    .sort(
      (a, b) =>
        a.province.localeCompare(b.province) ||
        a.field.localeCompare(b.field) ||
        a.delta - b.delta ||
        a.reason.localeCompare(b.reason),
    )
  for (const proposal of shocks) {
    resolutions.push(applyModify(state, proposal, spent))
  }

  const events: EventResolution[] = gm.events.map((event) =>
    applyEvent(state, event, spent),
  )

  resolutions.push(...resolveManeuvers(state, gm.proposals, rng, attacked, usedUnits, fallbackExhausted))

  const capacityAfter = applySupply(state)
  for (const note of capacityAfter) {
    logistics.push(
      `${note.name}: ${note.garrisonStrength} strength exceeds supply capacity ${note.capacity}. Effective supply ${note.effectiveSupply} (network ${note.baseSupply}).`,
    )
  }

  const controlChanges: ControlChange[] = []
  for (const province of state.provinces) {
    const previous = beforeControl.get(province.id)
    if (previous && previous !== province.controller) {
      controlChanges.push({
        provinceId: province.id,
        name: province.name,
        from: previous,
        to: province.controller,
      })
    }
  }
  const changedIds = new Set(controlChanges.map((change) => change.provinceId))

  for (const province of state.provinces) {
    if (province.controller !== province.owner) {
      province.unrest = clamp(province.unrest + 5, 0, 100)
    } else {
      province.unrest = clamp(province.unrest - 3, 0, 100)
    }
    if (province.supply < 25) {
      province.unrest = clamp(province.unrest + 4, 0, 100)
    }
    if (province.unrest >= 85 && province.units.length > 0) {
      for (const unit of fightingUnits(province.units)) {
        const loss = Math.min(4, unit.strength)
        if (unit.faction === "central") state.cpStrengthLost += loss
        unit.strength = Math.max(0, unit.strength - 4)
      }
      logistics.push(
        `${province.name} is near revolt. Formations there lose strength.`,
      )
    }
    const previous = beforeSupply.get(province.id) ?? province.supply
    if (previous >= 30 && province.supply < 30 && province.units.length > 0) {
      const cut =
        changedIds.has(province.id) ||
        province.neighbors.some((id) => changedIds.has(id)) ||
        province.rail.some((id) => changedIds.has(id))
      logistics.push(
        cut
          ? `${province.name} is cut off this fortnight and drops below supply 30. Battles already fought used the supply at the start. Its formations cannot advance next fortnight. ${describeSupplyProblem(province)}`
          : `${province.name} drops below supply 30. Its formations cannot advance next fortnight. ${describeSupplyProblem(province)}`,
      )
    }
  }

  for (const province of state.provinces) {
    province.units = standingUnits(province.units)
    province.fort = clamp(Math.round(province.fort), 0, 3)
    province.unrest = clamp(Math.round(province.unrest), 0, 100)
    province.supply = clamp(Math.round(province.supply), 0, 100)
  }

  for (const faction of ["central", "russia"] as const) {
    const income = projectIncome(state, faction)
    state.treasury[faction] = addPurse(state.treasury[faction], income)
    logistics.push(
      `${FACTION_LABEL[faction]} collect ${income.mp} manpower and ${income.ip} industry.`,
    )
  }
  logistics.push(...reinforceFaction(state, "central", attacked, fallbackExhausted))
  logistics.push(...reinforceFaction(state, "russia", attacked, fallbackExhausted))

  const raising = gm.proposals
    .filter((proposal) => proposal.type === "cancelRecruit" || proposal.type === "recruit")
    .sort((a, b) => {
      if (a.type !== b.type) return a.type === "cancelRecruit" ? -1 : 1
      return JSON.stringify(a).localeCompare(JSON.stringify(b))
    })
  for (const proposal of raising) {
    resolutions.push(applyProposal(state, proposal, usedUnits, fortified, spent, rng, attacked))
  }
  logistics.push(...advanceBuilds(state))

  noteCaptures(state)

  // Home-city warnings land the fortnight the ground changes hands (ADR 024),
  // not only on the end screen.
  for (const change of controlChanges) {
    if (change.to === "russia" && homeCityWarnings(state).some((w) => w.provinceId === change.provinceId)) {
      const warning = homeCityWarnings(state).find((w) => w.provinceId === change.provinceId)!
      logistics.push(`HOME CITY LOST. ${warning.message}`)
    } else if (change.from === "russia" && change.to === "central") {
      const recaptured = homeCityWarnings(state).find((w) => w.provinceId === change.provinceId)
      if (!recaptured) {
        logistics.push(
          `${change.name} is retaken. Hold it to the close: a home city lost in any earlier fortnight still rules out a Brilliant.`,
        )
      }
    }
  }
  for (const warning of homeCityWarnings(state)) {
    if (warning.level !== "threatened") continue
    if (controlChanges.some((change) => change.provinceId === warning.provinceId)) continue
    logistics.push(`HOME CITY AT RISK. ${warning.message}`)
  }

  const decision = decideFortnight(state)
  if (decision) {
    state.result = decision
    logistics.push(
      `The campaign ends: ${gradeLabel(decision.grade)}. ${decision.reason} ${describeScore(state, decision.grade, decision.captured)}`,
    )
  }

  const record: TurnRecord = {
    turn: state.turn,
    date: state.date,
    narration: gm.narration,
    diplomacy: gm.diplomacy,
    resolutions,
    events,
    controlChanges,
    logistics,
    notes: options.notes ?? [],
    gmSource: options.gmSource ?? "mock",
    warning: options.warning,
    gmDebug: options.gmDebug,
  }

  // Always advance the turn index so server commit can store under expectedTurn+1.
  // When the campaign ends, keep the calendar on the fortnight that closed so the
  // final map still shows that date before the grade screen (issue #62).
  state.turn += 1
  if (!state.result) {
    state.date = scenarioDate(state.scenario, state.turn)
  }
  return { state, record }
}

function decidedRecord(state: GameState, narration: string): TurnRecord {
  return {
    turn: state.turn,
    date: state.date,
    narration,
    diplomacy: [],
    resolutions: [],
    events: [],
    controlChanges: [],
    logistics: [],
    notes: [],
    gmSource: "mock",
  }
}

function applyProposal(
  state: GameState,
  proposal: Proposal,
  usedUnits: Set<string>,
  fortified: Set<string>,
  spent: { unrest: Map<string, number>; supply: Map<string, number> },
  rng: () => number,
  attacked: Set<string>,
): Resolution {
  switch (proposal.type) {
    case "move":
      return applyMove(state, proposal, usedUnits)
    case "attack":
      return applyAttack(state, proposal, usedUnits, rollD6(rng), attacked)
    case "fortify":
      return applyFortify(state, proposal, fortified, usedUnits)
    case "modify":
      return applyModify(state, proposal, spent)
    case "recruit":
      return applyRecruit(state, proposal)
    case "cancelRecruit":
      return applyCancelRecruit(state, proposal)
  }
}

export function applyMove(
  state: GameState,
  proposal: MoveProposal,
  usedUnits: Set<string>,
): Resolution {
  const located = findUnit(state, proposal.unit)
  if (!located) {
    return reject(proposal, "Unknown formation.")
  }
  const { unit, province } = located
  if (usedUnits.has(unit.id)) {
    return reject(proposal, `${unit.name} already has orders this fortnight.`)
  }
  const destination = findProvince(state, proposal.to)
  if (!destination) return reject(proposal, "Unknown destination.")
  if (!province.neighbors.includes(destination.id)) {
    return reject(
      proposal,
      `${province.name} and ${destination.name} do not share a border.`,
    )
  }
  if (destination.controller !== unit.faction) {
    return reject(
      proposal,
      `${unit.name} cannot enter ${destination.name}; it is held by ${FACTION_LABEL[destination.controller]}. Attack instead.`,
    )
  }
  // Fall back (ADR 024): below supply 30 a move to a better-supplied friendly
  // province is allowed and pays straggler attrition; anything else is refused.
  const fallback = province.supply < 30 && destination.supply > province.supply
  if (province.supply < 30 && !fallback) {
    return reject(
      proposal,
      `${unit.name} cannot advance from ${province.name}: supply is ${province.supply} (need 30). ${describeSupplyProblem(province)}`,
    )
  }

  const party = partyOf(province.units, [unit.id])
  if (party.some((member) => usedUnits.has(member.id))) {
    return reject(proposal, `${unit.name} already has orders this fortnight.`)
  }
  let attrition = 0
  if (fallback) {
    for (const member of party) {
      const loss = fallbackAttritionLoss(member.strength)
      attrition += loss
      member.strength -= loss
      member.morale = clamp(member.morale + FALLBACK_MORALE_COST, 1, 100)
    }
  }
  const leaving = new Set(party.map((member) => member.id))
  province.units = province.units.filter((item) => !leaving.has(item.id))
  destination.units.push(...party)
  for (const member of party) usedUnits.add(member.id)
  return {
    proposal,
    status: "applied",
    summary:
      `${unit.name} moves from ${province.name} to ${destination.name}.` +
      (fallback
        ? ` Falling back from supply ${province.supply}: stragglers cost ${attrition} strength.`
        : ""),
  }
}

/** Single-attack dry run or advisor legality — delegates to `resolveManeuvers`. */
export function applyAttack(
  state: GameState,
  proposal: AttackProposal,
  usedUnits: Set<string>,
  roll: number,
  attacked: Set<string> = new Set(),
): Resolution {
  const attackKey = `attack|${proposal.target}|${proposal.from}|${[...proposal.units].sort().join(",")}`
  const resolutions = resolveManeuvers(
    state,
    [proposal],
    fixedRollRng(roll),
    attacked,
    usedUnits,
  )
  const battleLine = resolutions.find(
    (item) =>
      item.proposal.type === "attack" &&
      item.proposal.from === proposal.from &&
      item.proposal.target === proposal.target,
  )
  if (battleLine) return battleLine
  const rejected = resolutions.find(
    (item) => item.proposal.type === "attack" && item.status === "rejected",
  )
  if (rejected) return rejected
  return reject(proposal, `Attack ${attackKey} produced no resolution.`)
}

function retreatDestination(
  state: GameState,
  from: Province,
  faction: Faction,
  blocked: readonly string[],
): Province | null {
  const closed = new Set(blocked)
  const options = from.neighbors
    .map((id) => findProvince(state, id))
    .filter(
      (province): province is Province =>
        !!province && province.controller === faction && !closed.has(province.id),
    )
  options.sort(
    (a, b) => b.supply - a.supply || a.name.localeCompare(b.name),
  )
  return options[0] ?? null
}

/** Units a queued fortify will have marked busy before maneuvers run. */
export function maneuverReservations(
  state: Pick<GameState, "provinces" | "treasury">,
  proposals: Proposal[],
): Set<string> {
  const copy = structuredClone(state) as GameState
  const used = new Set<string>()
  const fortified = new Set<string>()
  const digging = proposals
    .filter((proposal): proposal is FortifyProposal => proposal.type === "fortify")
    .sort((a, b) => a.province.localeCompare(b.province))
  for (const proposal of digging) applyFortify(copy, proposal, fortified, used)
  return used
}

export function applyFortify(
  state: GameState,
  proposal: FortifyProposal,
  fortified: Set<string>,
  usedUnits: Set<string> = new Set(),
): Resolution {
  const province = findProvince(state, proposal.province)
  if (!province) return reject(proposal, "Unknown province.")
  if (fortified.has(province.id)) {
    return reject(
      proposal,
      `${province.name} is already digging in this fortnight.`,
    )
  }
  const garrison = independentFormations(
    province.units.filter((unit) => unit.faction === province.controller),
  )
  if (!garrison.length) {
    return reject(proposal, `No fortifiable garrison in ${province.name}.`)
  }
  const busy = garrison.find((unit) => usedUnits.has(unit.id))
  if (busy) {
    return reject(proposal, `${busy.name} already has orders this fortnight.`)
  }
  const pending = province.fortPending ?? 0
  if (province.fort + pending >= 3) {
    return reject(proposal, `${province.name} is already fortified to level 3.`)
  }
  if (province.supply < 40) {
    return reject(
      proposal,
      `${province.name} lacks the supply to dig (supply ${province.supply}, need 40).`,
    )
  }
  const faction = province.controller
  const purse = state.treasury[faction]
  if (purse.ip < FORTIFY_IP_COST) {
    return reject(
      proposal,
      `${FACTION_LABEL[faction]} lack industry to dig in (${purse.ip} IP, need ${FORTIFY_IP_COST}).`,
    )
  }
  state.treasury[faction] = { ...purse, ip: purse.ip - FORTIFY_IP_COST }
  province.fortPending = pending + 1
  fortified.add(province.id)
  for (const unit of garrison) {
    for (const member of partyOf(province.units, [unit.id])) {
      usedUnits.add(member.id)
    }
  }
  return {
    proposal,
    status: "applied",
    summary: `${province.name} digs in (${FORTIFY_IP_COST} IP). The garrison holds the ground this fortnight; entrenchments finish next fortnight at level ${province.fort + province.fortPending}.`,
  }
}

/**
 * Modify deltas are clamped to ±20 per province per field per turn.
 * Events share this ±20 budget. Supply changes adjust the stockpile
 * modifier; the rail network still recomputes the base. Unrest and the
 * resulting fields stay inside 0–100.
 */
export function applyModify(
  state: GameState,
  proposal: ModifyProposal,
  spent: { unrest: Map<string, number>; supply: Map<string, number> },
): Resolution {
  const province = findProvince(state, proposal.province)
  if (!province) return reject(proposal, "Unknown province.")
  const bucket = spent[proposal.field]
  const already = bucket.get(province.id) ?? 0
  const next = clamp(already + proposal.delta, -MODIFY_LIMIT, MODIFY_LIMIT)
  const applied = next - already
  if (applied === 0) {
    return reject(
      proposal,
      `${label(proposal.field)} in ${province.name} has already changed by ${signed(already)} this fortnight (±20).`,
    )
  }

  let ceilingNote = ""
  if (proposal.field === "unrest") {
    const updated = clamp(province.unrest + applied, 0, 100)
    if (updated === province.unrest) {
      return reject(
        proposal,
        `Unrest in ${province.name} is already at ${province.unrest}.`,
      )
    }
    province.unrest = updated
  } else {
    const updated = clamp(province.supplyModifier + applied, -40, 40)
    const effective = updated - province.supplyModifier
    if (effective === 0) {
      return reject(
        proposal,
        `Supply stocks at ${province.name} cannot shift further (modifier ${signed(province.supplyModifier)}).`,
      )
    }
    province.supplyModifier = updated
    applySupply(state)
    if (effective !== applied) {
      ceilingNote = ` Stockpile cap held the change to ${signed(effective)}.`
    }
  }

  bucket.set(province.id, already + applied)
  const clampNote =
    applied !== proposal.delta
      ? ` Requested ${signed(proposal.delta)}, clamped to ${signed(applied)} (±20 per turn).`
      : ""
  const fieldLabel = proposal.field === "unrest" ? "Unrest" : "Supply"
  const value =
    proposal.field === "unrest" ? province.unrest : province.supply
  return {
    proposal,
    status: "applied",
    summary: `${fieldLabel} at ${province.name} ${proposal.reason ? `(${proposal.reason}) ` : ""}is now ${value}, change ${signed(applied)}.${clampNote}${ceilingNote}`,
  }
}

type FieldSpend = { unrest: Map<string, number>; supply: Map<string, number> }

/**
 * Who an event may target. Returns a rejection reason, or null when it may land.
 * Central Powers home soil is off-limits to every event.
 */
export function eventGate(state: GameState, event: GameEvent): string | null {
  const province = findProvince(state, event.province)
  if (!province) return `Event names an unknown province (${event.province}).`
  if (province.owner === "central" && province.controller === "central") {
    return `Events cannot target Central Powers home soil (${province.name}).`
  }
  switch (event.type) {
    case "partisans":
      if (!(province.controller !== province.owner && province.unrest >= 55)) {
        return "Partisans need an occupied province with unrest of at least 55."
      }
      return null
    case "strike":
      if (province.owner !== "russia") return "A strike only reaches Russian railways."
      return null
    case "epidemic":
      if (!(province.owner === "russia" || province.controller === "russia")) {
        return "An epidemic only spreads on Russian soil or where Russia holds the ground."
      }
      return null
    case "breakthrough":
      if (province.controller !== "russia") {
        return "A breakthrough only lifts morale where Russia holds the ground."
      }
      return null
  }
}

function takeBudget(bucket: Map<string, number>, provinceId: string, delta: number): number {
  const already = bucket.get(provinceId) ?? 0
  const applied = clamp(already + delta, -MODIFY_LIMIT, MODIFY_LIMIT) - already
  if (applied !== 0) bucket.set(provinceId, already + applied)
  return applied
}

function applyEvent(state: GameState, event: GameEvent, spent: FieldSpend): EventResolution {
  const reason = eventGate(state, event)
  if (reason) return { event, status: "rejected", summary: reason }
  const province = findProvince(state, event.province)
  if (!province) {
    return {
      event,
      status: "rejected",
      summary: `Event names an unknown province (${event.province}).`,
    }
  }
  const note = event.note ? ` ${event.note}` : ""

  switch (event.type) {
    case "partisans": {
      const applied = takeBudget(spent.unrest, province.id, 15)
      const limited = applied !== 15
      if (applied !== 0) province.unrest = clamp(province.unrest + applied, 0, 100)
      const target = [...fightingUnits(province.units)].sort((a, b) => b.strength - a.strength)[0]
      if (target) {
        const loss = Math.min(8, target.strength)
        if (target.faction === "central") state.cpStrengthLost += loss
        target.strength = Math.max(0, target.strength - 8)
      }
      const hurt = target ? ` ${target.name} loses 8 strength.` : ""
      const unrestLine = limited
        ? "Unrest is held at the fortnight's limit."
        : `Unrest is now ${province.unrest}.`
      return {
        event,
        status: "applied",
        summary: `Partisans in ${province.name}. ${unrestLine}${hurt}${note}`,
      }
    }
    case "strike": {
      const applied = takeBudget(spent.supply, province.id, -15)
      if (applied !== 0) {
        province.supplyModifier = clamp(province.supplyModifier + applied, -40, 40)
        applySupply(state)
      }
      const limit = applied !== -15 ? " Supply is held at the fortnight's limit." : ""
      return {
        event,
        status: "applied",
        summary: `A railway strike at ${province.name}. Supply is now ${province.supply}.${limit}${note}`,
      }
    }
    case "epidemic": {
      if (!province.units.length) {
        return {
          event,
          status: "rejected",
          summary: `No formations in ${province.name} to fall ill.`,
        }
      }
      for (const unit of province.units) {
        unit.morale = clamp(unit.morale - 12, 0, 100)
      }
      return {
        event,
        status: "applied",
        summary: `Sickness in ${province.name}. Morale falls.${note}`,
      }
    }
    case "breakthrough": {
      if (!province.units.length) {
        return {
          event,
          status: "rejected",
          summary: `No formations in ${province.name} to rally.`,
        }
      }
      for (const unit of province.units) {
        unit.morale = clamp(unit.morale + 8, 0, 100)
      }
      return {
        event,
        status: "applied",
        summary: `A local breakthrough at ${province.name}. The troops there take heart.${note}`,
      }
    }
  }
}

export function applyRecruit(state: GameState, proposal: RecruitProposal): Resolution {
  const province = findProvince(state, proposal.province)
  if (!province) return reject(proposal, "Unknown province.")
  if (!recruitmentYard(province, proposal.faction)) {
    return reject(
      proposal,
      `${province.name} cannot raise troops for ${FACTION_LABEL[proposal.faction]}. Depots and home cities need supply 60.`,
    )
  }
  const cost = RECRUIT[proposal.kind]
  const purse = state.treasury[proposal.faction]
  if (!canAfford(purse, proposal.kind)) {
    return reject(
      proposal,
      `${FACTION_LABEL[proposal.faction]} cannot afford ${cost.label} (${cost.mp} manpower, ${cost.ip} industry).`,
    )
  }
  const pending = state.queue.filter(
    (job) => job.faction === proposal.faction && job.provinceId === province.id,
  )
  if (pending.length >= 2) {
    return reject(proposal, `${province.name} already has two formations in the yards.`)
  }
  state.treasury[proposal.faction] = pay(purse, proposal.kind)
  const job = {
    id: `${proposal.faction}-raise-${province.id}-${state.turn}-${proposal.kind}-${state.queue.length}`,
    faction: proposal.faction,
    provinceId: province.id,
    kind: proposal.kind,
    remaining: cost.turns,
    name: raisedName(province.name, proposal.kind, state.queue.length),
  }
  state.queue.push(job)
  const when = cost.turns === 1 ? "this fortnight closes" : "two fortnights"
  return {
    proposal,
    status: "applied",
    summary: `${FACTION_LABEL[proposal.faction]} raise ${job.name} at ${province.name}. It arrives when ${when}.`,
  }
}

export function applyCancelRecruit(state: GameState, proposal: CancelRecruitProposal): Resolution {
  const index = state.queue.findIndex((job) => job.id === proposal.id)
  if (index < 0) return reject(proposal, "That formation is not in the yards.")
  const job = state.queue[index]
  state.queue.splice(index, 1)
  state.treasury[job.faction] = refund(state.treasury[job.faction], job.kind)
  return {
    proposal,
    status: "applied",
    summary: `${job.name} is cancelled at the yards. The manpower and industry are returned.`,
  }
}

function advanceBuilds(state: GameState): string[] {
  const notes: string[] = []
  const still = []
  for (const job of state.queue) {
    job.remaining -= 1
    if (job.remaining > 0) {
      still.push(job)
      continue
    }
    const province = findProvince(state, job.provinceId)
    if (!province || province.controller !== job.faction) {
      state.treasury[job.faction] = refund(state.treasury[job.faction], job.kind)
      notes.push(`${job.name} is lost with ${province?.name ?? "its yard"}. The stocks are returned.`)
      continue
    }
    const stats = RECRUIT[job.kind]
    province.units.push({
      id: job.id,
      name: job.name,
      faction: job.faction,
      strength: stats.strength,
      maxStrength: stats.strength,
      morale: stats.morale,
      kind: job.kind,
      echelon: job.echelon ?? "army",
      ...(job.parentId ? { parentId: job.parentId } : {}),
    })
    notes.push(`${job.name} arrives at ${province.name}.`)
  }
  state.queue = still
  return notes
}

function raisedName(province: string, kind: UnitKind, salt: number): string {
  const title =
    kind === "infantry" ? "Reserve Corps" : kind === "cavalry" ? "Reserve Cavalry" : "Heavy Artillery"
  return salt % 2 === 0 ? `${province} ${title}` : `${province} ${title} II`
}

function label(field: "unrest" | "supply"): string {
  return field === "unrest" ? "Unrest" : "Supply"
}

function reject(proposal: Proposal, summary: string): Resolution {
  return { proposal, status: "rejected", summary }
}

export function findProvince(
  state: GameState,
  id: string,
): Province | undefined {
  return state.provinces.find((province) => province.id === id)
}

export function findUnit(
  state: GameState,
  id: string,
): { unit: Unit; province: Province } | undefined {
  for (const province of state.provinces) {
    const unit = province.units.find((item) => item.id === id)
    if (unit) return { unit, province }
  }
  return undefined
}

export type EngagementPreview = {
  attack: number
  defense: number
  ratio: number
  empty: boolean
  origins: number
  encircled: boolean
  multiplier: number
}

export function engagementOdds(
  state: GameState,
  fromId: string,
  targetId: string,
  unitIds: string[],
): EngagementPreview | null {
  return combinedEngagementOdds(state, targetId, [{ fromId, unitIds }])
}

/** Odds before the d6 for one battle fought from several provinces at once. */
export function combinedEngagementOdds(
  state: GameState,
  targetId: string,
  prongs: { fromId: string; unitIds: string[] }[],
): EngagementPreview | null {
  const target = findProvince(state, targetId)
  if (!target || !prongs.length) return null
  const prepared = prongsFromIds((id) => findProvince(state, id), prongs)
  if (!prepared) return null
  const { attack, multiplier, origins } = assaultAttackPower(target, prepared)
  const originIds = [...new Set(prepared.map((prong) => prong.from.id))]
  const defenders = fightingUnits(target.units.filter((unit) => unit.faction === target.controller))
  const defense = defenderPower(defenders, defenderSupplyInProvince(target), target.terrain, target.fort)
  const encircled =
    origins > 1 &&
    defenders.length > 0 &&
    retreatDestination(state, target, target.controller, originIds) === null
  return {
    attack,
    defense,
    ratio: defense <= 0 ? Infinity : attack / Math.max(8, defense),
    empty: defenders.length === 0,
    origins,
    encircled,
    multiplier,
  }
}
