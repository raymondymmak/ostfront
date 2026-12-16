import { CATALOG_BY_ID } from "@/lib/data/catalog"
import { scenarioSpec } from "@/lib/data/objectives"
import { independentFormations } from "@/lib/engine/echelon"
import { CONVERGING_FLANK_MIN_SUPPLY } from "@/lib/engine/supply"
import { combinedEngagementOdds, engagementOdds, findProvince } from "@/lib/engine/turn"
import { standing } from "@/lib/engine/victory"
import { formatDate } from "@/lib/format"
import { centralEncirclementRiskIds } from "@/lib/ui/encirclement-risk"
import { legalTargets } from "@/lib/ui/legal-targets"
import { formatUiOddsForAdvisor } from "@/lib/ui/odds-band"
import {
  provinceIdsThatWouldEmptyDepot,
  provinceIdsWithThinDepotGarrison,
} from "@/lib/ui/order-warnings"
import {
  formatQueuedOrderLine,
  leaveDepotGarrison,
  playerOrdersToQueued,
  type QueuedOrder,
} from "@/lib/orders"
import { FACTION_LABEL } from "@/lib/format"
import { provinceLabel } from "@/lib/news/battle"
import type { Faction, GameState, PlayerOrder, Province, TurnRecord } from "@/lib/types"

/** UI selection — always present in GAME_FACTS (engine id + panel fields). */
export function renderSelectedProvinceGameFacts(
  map: GameState,
  selectedProvinceId: string | null | undefined,
  queue: QueuedOrder[],
): string {
  if (!selectedProvinceId) {
    return "Selected province (UI): none — click a province on the map or open the Province tab."
  }
  const province = findProvince(map, selectedProvinceId)
  if (!province) {
    return `Selected province (UI): id ${selectedProvinceId} not found on the board.`
  }
  const targets = legalTargets(map, selectedProvinceId, queue)
  const centralStrength = province.units
    .filter((unit) => unit.faction === "central")
    .reduce((sum, unit) => sum + unit.strength, 0)
  const neighbors = province.neighbors.map((id) => provinceLabel(id)).join(", ")
  const orderAtk = targets.attack.map((id) => provinceLabel(id)).join(", ") || "none"
  const orderMove = targets.move.map((id) => provinceLabel(id)).join(", ") || "none"
  const owner =
    province.controller === province.owner
      ? `${FACTION_LABEL[province.controller]} (legal owner)`
      : `${FACTION_LABEL[province.controller]}-held; owner ${FACTION_LABEL[province.owner]}`
  const depot = province.depot === province.controller ? "depot here" : "not a depot"
  return [
    `Selected province (UI): ${province.name} (${province.id}).`,
    `Controller: ${owner}; supply ${province.supply}; fort level ${province.fort}; ${depot}; central strength ${centralStrength}.`,
    `Neighbors: ${neighbors || "none"}.`,
    `Orderable from selection: attack → ${orderAtk}; move → ${orderMove}.`,
  ].join(" ")
}

/** Expand deictic follow-ups ("this one", "here") to the selected province name. */
export function resolveDeicticUserMessage(
  content: string,
  map: GameState,
  selectedProvinceId?: string | null,
): string {
  if (!selectedProvinceId) return content
  const province = findProvince(map, selectedProvinceId)
  if (!province) return content
  const name = province.name
  return content
    .replace(/\bthis one\b/gi, name)
    .replace(/\bthis province\b/gi, name)
    .replace(/\bthe selected province\b/gi, name)
    .replace(/\bhere\b/gi, name)
}

export type AdvisorGameFactsContext = {
  /** Latest player message (deictic-resolved by the caller when available). */
  latestUserMessage?: string
  log?: TurnRecord[]
}

/**
 * Compact engine facts (up to 12 lines) injected before each advisor reply — no full-board dump.
 * Priority: calendar/selection, then the provinces the player actually asked about,
 * what changed since the last closed fortnight, queued arrows/odds, then board risks.
 */
export function renderAdvisorGameFacts(
  map: GameState,
  queued: PlayerOrder[],
  selectedProvinceId?: string | null,
  context: AdvisorGameFactsContext = {},
): string[] {
  const spec = scenarioSpec(map.scenario)
  const fortnight = Math.min(map.turn + 1, spec.length)
  const remaining = Math.max(0, spec.length - (map.turn + 1))
  const endDate = formatDate(spec.length - 1)
  const board = standing(map)
  const queue = playerOrdersToQueued(queued)
  const mentionedIds = context.latestUserMessage
    ? mentionedProvinceIdsForQuestion(map, context.latestUserMessage, selectedProvinceId)
    : []
  const lines: string[] = [
    `Fortnight ${fortnight} of ${spec.length}; ${remaining} fortnight(s) remain; campaign ends ${endDate} (${spec.kicker}).`,
    `Dispatch date: ${map.date}.`,
    `Eastern victory points held: ${board.captured} of ${board.available}.`,
    renderSelectedProvinceGameFacts(map, selectedProvinceId, queue),
  ]

  for (const line of renderQuestionFocusLines(map, queued, mentionedIds, context.latestUserMessage ?? "")) {
    lines.push(line)
  }
  if (context.log) {
    lines.push(renderSinceLastTurnLine(context.log, mentionedIds))
  }

  const queuedLine = renderQueuedArrowsLine(map, queue)
  if (queuedLine) lines.push(queuedLine)

  const oddsLine = renderQueuedUiOddsLine(map, queued, selectedProvinceId)
  if (oddsLine) lines.push(oddsLine)

  // Odds questions with nothing queued still get one grounded engine figure:
  // the obvious candidate attack's preview (never an invented ratio), honoring
  // any named origin/target/formation pin instead of substituting the strongest.
  if (context.latestUserMessage) {
    const questionCandidate = candidateAttackForQuestion(map, context.latestUserMessage, mentionedIds)
    if (questionCandidate?.kind === "preview") {
      const formationBit = questionCandidate.formationNames.length
        ? ` (${questionCandidate.formationNames.join(", ")})`
        : ""
      lines.push(
        `Candidate attack preview (engine preview${queued.some((order) => order.type === "attack") ? " alongside your queued arrows" : ", nothing queued on it"}): ${provinceLabel(questionCandidate.fromId)}${formationBit}→${provinceLabel(questionCandidate.targetId)} — ${formatUiOddsForAdvisor(questionCandidate.preview)}.`,
      )
    } else if (questionCandidate?.kind === "unavailable") {
      lines.push(
        `Candidate attack preview: cannot be isolated — ${questionCandidate.reason}. Do not substitute another origin's odds.`,
      )
    } else if (asksForGenericCandidate(map, context.latestUserMessage)) {
      const candidate = bestCandidateAttack(map)
      if (candidate) {
        lines.push(
          `Candidate attack preview (engine preview${queued.some((order) => order.type === "attack") ? " alongside your queued arrows" : ", nothing queued on it"}): ${provinceLabel(candidate.fromId)}→${provinceLabel(candidate.targetId)} — ${formatUiOddsForAdvisor(candidate.preview)}.`,
        )
      }
    }
  }

  const unguarded = unguardedCentralLine(map)
  if (unguarded) lines.push(unguarded)

  const lowSupply = map.provinces
    .filter((province) => province.controller === "central" && province.supply < 30)
    .map((province) => provinceLabel(province.id))
  if (lowSupply.length) {
    lines.push(`Central provinces below supply 30 (cannot march): ${lowSupply.join(", ")}.`)
  }

  const depotEmpty = provinceIdsThatWouldEmptyDepot(map, queue).map((id) => provinceLabel(id))
  if (depotEmpty.length) {
    lines.push(`Queued march(es) would empty depot(s): ${depotEmpty.join(", ")}.`)
  }

  const depotThin = provinceIdsWithThinDepotGarrison(map, queue)
    .filter((id) => !depotEmpty.includes(id))
    .map((id) => provinceLabel(id))
  if (depotThin.length) {
    lines.push(`Queued march(es) leave thin depot garrison: ${depotThin.join(", ")}.`)
  }

  const encircle = centralEncirclementRiskIds(map).map((id) => provinceLabel(id))
  if (encircle.length) {
    lines.push(`Encirclement risk (thin friendly exits): ${encircle.join(", ")}.`)
  }

  if (map.result) {
    lines.push("Campaign is over; do not suggest orders.")
  }

  const focusIds = focusProvinceIds(map, queued, selectedProvinceId).filter(
    (id) => id !== selectedProvinceId && !mentionedIds.includes(id),
  )
  for (const fromId of focusIds.slice(0, 2)) {
    if (lines.length >= 12) break
    const slice = legalMoveFactLine(map, fromId, queue)
    if (slice) lines.push(slice)
  }

  return lines.slice(0, 12)
}

export function factionStrength(province: Province, faction: Faction): number {
  return province.units
    .filter((unit) => unit.faction === faction)
    .reduce((sum, unit) => sum + unit.strength, 0)
}

/** Same marching-column selection as DISPATCH contacts (independent formations, depot garrison left). */
export function marchingColumnIds(province: Province, faction: Faction): string[] {
  const available = independentFormations(
    province.units.filter((unit) => unit.faction === faction),
  )
  return leaveDepotGarrison(available, province.depot === faction, false).map((unit) => unit.id)
}

type FoeNeighborThreat = {
  province: Province
  strength: number
  preview: ReturnType<typeof engagementOdds>
}

/** Strongest enemy-held neighbor that could march into `province` right now (supply ≥ 30). */
export function strongestFoeNeighbor(map: GameState, province: Province): FoeNeighborThreat | null {
  let best: FoeNeighborThreat | null = null
  for (const neighborId of province.neighbors) {
    const neighbor = findProvince(map, neighborId)
    if (!neighbor || neighbor.controller === province.controller) continue
    const strength = factionStrength(neighbor, neighbor.controller)
    if (!strength || neighbor.supply < 30) continue
    const unitIds = marchingColumnIds(neighbor, neighbor.controller)
    if (!unitIds.length) continue
    const preview = engagementOdds(map, neighbor.id, province.id, unitIds)
    if (!best || strength > best.strength) best = { province: neighbor, strength, preview }
  }
  return best
}

export type CandidateAttack = {
  fromId: string
  targetId: string
  preview: NonNullable<ReturnType<typeof engagementOdds>>
}

/**
 * Strongest unqueued candidate attack by engine preview (same marching-column
 * selection as DISPATCH contacts): an undefended target first, then the
 * highest finite ratio. Optionally pinned to an origin or a target province.
 */
export function bestCandidateAttack(
  map: GameState,
  options: { fromId?: string; targetId?: string; unitIds?: string[] } = {},
): CandidateAttack | null {
  let best: CandidateAttack | null = null
  let bestRank = -Infinity
  for (const origin of map.provinces) {
    if (origin.controller !== "central" || origin.supply < 30) continue
    if (options.fromId && origin.id !== options.fromId) continue
    const unitIds = options.unitIds ?? marchingColumnIds(origin, "central")
    if (!unitIds.length) continue
    for (const neighborId of origin.neighbors) {
      if (options.targetId && neighborId !== options.targetId) continue
      const target = findProvince(map, neighborId)
      if (!target || target.controller === "central") continue
      const preview = engagementOdds(map, origin.id, target.id, unitIds)
      if (!preview) continue
      const rank = preview.empty ? Number.POSITIVE_INFINITY : preview.ratio
      if (!Number.isFinite(rank) && !preview.empty) continue
      if (rank > bestRank) {
        bestRank = rank
        best = { fromId: origin.id, targetId: target.id, preview }
      }
    }
  }
  return best
}

const FORMATION_GENERIC_TOKENS = new Set([
  "german", "austro", "hungarian", "central", "army", "corps", "artillery", "infantry",
  "cavalry", "garrison", "group", "heavy", "the", "of", "and",
])

function foldedWordSet(text: string): Set<string> {
  return new Set(foldDiacritics(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
}

/**
 * Formations named in the question ("the 11th Army", "Mackensen"), matched on
 * distinctive name tokens. When an origin is pinned, formations posting
 * elsewhere come back as unresolved — their preview must never be substituted.
 */
export function namedFormationIds(
  map: GameState,
  question: string,
  originId?: string | null,
): { unitIds: string[]; formationNames: string[]; unresolved: string | null } {
  const words = foldedWordSet(question)
  const matched: Array<{ unitId: string; name: string; provinceId: string }> = []
  for (const province of map.provinces) {
    for (const unit of province.units) {
      if (unit.faction !== "central") continue
      const tokens = foldDiacritics(unit.name).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
      const strong = tokens.filter(
        (token) => !FORMATION_GENERIC_TOKENS.has(token) && (/\d/.test(token) || token.length >= 5),
      )
      if (strong.some((token) => words.has(token))) {
        matched.push({ unitId: unit.id, name: unit.name, provinceId: province.id })
      }
    }
  }
  if (!matched.length) return { unitIds: [], formationNames: [], unresolved: null }
  const formationNames = [...new Set(matched.map((item) => item.name))]
  if (originId) {
    const here = matched.filter((item) => item.provinceId === originId)
    if (!here.length) {
      const places = [...new Set(matched.map((item) => item.provinceId))]
      return {
        unitIds: [],
        formationNames,
        unresolved: `${formationNames.join(", ")} is posting in ${places.map(provinceLabel).join(", ")}, not ${provinceLabel(originId)}`,
      }
    }
    return { unitIds: here.map((item) => item.unitId), formationNames, unresolved: null }
  }
  const places = new Set(matched.map((item) => item.provinceId))
  if (places.size > 1) {
    return {
      unitIds: [],
      formationNames,
      unresolved: `more than one formation matches that name (in ${[...places].map(provinceLabel).join(", ")})`,
    }
  }
  return { unitIds: matched.map((item) => item.unitId), formationNames, unresolved: null }
}

export type QuestionCandidate =
  | {
      kind: "preview"
      fromId: string
      targetId: string
      preview: NonNullable<ReturnType<typeof engagementOdds>>
      formationNames: string[]
    }
  | { kind: "unavailable"; reason: string; highlightId?: string }

/**
 * Candidate attack for an odds/attack question, honoring every named pin:
 * origin ("from Katowice"), target ("Kielce"), and formation ("11th Army").
 * A named pin that cannot be isolated returns `unavailable` — callers must
 * say so rather than substitute another origin's preview.
 */
export function candidateAttackForQuestion(
  map: GameState,
  question: string,
  mentionedIds: string[],
): QuestionCandidate | null {
  const fromMatch = question.match(/\bfrom\s+([^,?]+)/i)
  const intoMatch = question.match(/\b(?:into|against)\s+([^,?]+?)(?:\s+from|\?|$|,)/i)
  let originId = fromMatch?.[1] ? provinceIdFromLooseLabel(map, fromMatch[1]) : null
  let targetId = null as string | null
  const intoId = intoMatch?.[1] ? provinceIdFromLooseLabel(map, intoMatch[1]) : null
  if (intoId && findProvince(map, intoId)?.controller !== "central") targetId = intoId
  if (!targetId) {
    targetId = mentionedIds.find((id) => findProvince(map, id)?.controller !== "central") ?? null
  }
  if (!originId) {
    originId =
      mentionedIds.find((id) => findProvince(map, id)?.controller === "central") ?? null
  }

  const formations = namedFormationIds(map, question, originId)
  if (formations.unresolved) {
    return { kind: "unavailable", reason: formations.unresolved, highlightId: originId ?? targetId ?? undefined }
  }
  let unitIds: string[] | undefined
  if (formations.unitIds.length) {
    unitIds = formations.unitIds
    if (!originId) {
      const located = map.provinces.find((province) => province.units.some((unit) => unit.id === unitIds![0]))
      originId = located?.id ?? null
    }
  }
  if (!originId && !targetId) return null

  // Target named, origin not: pricing the strongest origin would substitute
  // another column's figure. Only a genuinely best-seeking question may
  // derive the origin; otherwise the preview cannot be isolated as asked.
  if (targetId && !originId && !/\b(?:best|strongest|obvious|easiest|weakest)\b/i.test(question)) {
    return {
      kind: "unavailable",
      reason: `no origin is named for ${provinceLabel(targetId)} — name where the attack comes from`,
      highlightId: targetId,
    }
  }

  if (originId && targetId) {
    const origin = findProvince(map, originId)!
    const target = findProvince(map, targetId)!
    if (target.controller === "central") {
      return {
        kind: "unavailable",
        reason: `${provinceLabel(targetId)} is already held by the Central Powers`,
        highlightId: targetId,
      }
    }
    if (!origin.neighbors.includes(targetId)) {
      return {
        kind: "unavailable",
        reason: `${provinceLabel(originId)} and ${provinceLabel(targetId)} share no border`,
        highlightId: targetId,
      }
    }
    if (origin.supply < 30) {
      return {
        kind: "unavailable",
        reason: `${provinceLabel(originId)} supply is ${origin.supply}, below the 30 a march needs`,
        highlightId: originId,
      }
    }
    const ids = unitIds ?? marchingColumnIds(origin, "central")
    const preview = ids.length ? engagementOdds(map, originId, targetId, ids) : null
    if (!preview) {
      return {
        kind: "unavailable",
        reason: `no marching column can be isolated from ${provinceLabel(originId)}`,
        highlightId: originId,
      }
    }
    return { kind: "preview", fromId: originId, targetId, preview, formationNames: formations.formationNames }
  }

  const best = bestCandidateAttack(map, {
    ...(originId ? { fromId: originId } : {}),
    ...(targetId ? { targetId } : {}),
    ...(unitIds ? { unitIds } : {}),
  })
  if (!best) {
    const pinned = originId ?? targetId
    return {
      kind: "unavailable",
      reason: `no legal attack preview can be isolated ${originId ? `from ${provinceLabel(originId)}` : `into ${provinceLabel(targetId!)}`}`,
      highlightId: pinned ?? undefined,
    }
  }
  return { ...best, kind: "preview" as const, formationNames: formations.formationNames }
}

/**
 * True only when the question genuinely asks for the best/obvious candidate
 * (or generic odds) with no false pin: no unknown place, no unresolved
 * pronoun referent ("attack them?"). Generic-candidate figures may be
 * quoted only then — never to answer a question as asked about a specific
 * column that cannot be isolated.
 */
export function asksForGenericCandidate(map: GameState, question: string): boolean {
  if (hasUnknownPlaceWord(map, question)) return false
  if (/\b(?:best|strongest|obvious|easiest|weakest)\b/i.test(question)) return true
  if (!/\b(?:odds|chance)\b/i.test(question)) return false
  if (/\b(?:them|they|it|that)\b/i.test(question)) return false
  return true
}

const PLACE_TOKEN_STOPWORDS = new Set([
  "what", "tell", "from", "can", "should", "is", "does", "how", "why", "and", "into", "the",
  "are", "was", "will", "would", "could", "did", "anything", "thanks", "sounds", "good",
  "yes", "okay", "sure", "please", "i", "my", "your",
])

/** True when the question names a capitalized place that is not on the map. */
export function hasUnknownPlaceWord(map: GameState, question: string): boolean {
  const known = new Set<string>()
  for (const province of map.provinces) {
    for (const label of provinceLabels(province)) {
      for (const token of foldDiacritics(label).toLowerCase().match(/[\p{L}]+/gu) ?? []) known.add(token)
    }
    for (const unit of province.units) {
      for (const token of foldDiacritics(unit.name).toLowerCase().match(/[\p{L}]+/gu) ?? []) known.add(token)
    }
  }
  for (const match of question.matchAll(/\p{Lu}[\p{L}]*/gu)) {
    const token = foldDiacritics(match[0]).toLowerCase()
    if (token.length < 3) continue
    if (PLACE_TOKEN_STOPWORDS.has(token) || known.has(token)) continue
    return true
  }
  return false
}

/**
 * Finite engine ratios the LLM may quote about the asked-about provinces:
 * enemy threat previews into them, and Central previews into them when they are enemy-held.
 */
export function questionThreatOddsTrimmed(map: GameState, mentionedIds: string[]): string[] {
  const out = new Set<string>()
  const push = (ratio: number | undefined) => {
    if (ratio == null || !Number.isFinite(ratio)) return
    out.add((Math.round(ratio * 10) / 10).toFixed(1).replace(/\.0$/, ""))
  }
  for (const id of mentionedIds) {
    const province = findProvince(map, id)
    if (!province) continue
    push(strongestFoeNeighbor(map, province)?.preview?.ratio)
    if (province.controller !== "central") {
      for (const neighborId of province.neighbors) {
        const neighbor = findProvince(map, neighborId)
        if (!neighbor || neighbor.controller !== "central" || neighbor.supply < 30) continue
        const unitIds = marchingColumnIds(neighbor, "central")
        if (!unitIds.length) continue
        push(engagementOdds(map, neighbor.id, province.id, unitIds)?.ratio)
      }
    }
  }
  return [...out]
}

/** Central-held provinces with no Central garrison but an enemy neighbor fielding troops. */
export function unguardedCentralProvinces(map: GameState): Province[] {
  return map.provinces.filter(
    (province) =>
      province.controller === "central" &&
      factionStrength(province, "central") === 0 &&
      province.neighbors.some((neighborId) => {
        const neighbor = findProvince(map, neighborId)
        return neighbor && neighbor.controller !== "central" && factionStrength(neighbor, neighbor.controller) > 0
      }),
  )
}

export function unguardedCentralLine(map: GameState): string | null {
  const unguarded = unguardedCentralProvinces(map)
  if (!unguarded.length) return null
  const parts = unguarded.slice(0, 3).map((province) => {
    const foe = strongestFoeNeighbor(map, province)
    const foeBit = foe
      ? ` — ${provinceLabel(foe.province.id)} next door fields ${foe.strength} strength at supply ${foe.province.supply}`
      : ""
    return `${provinceLabel(province.id)} empty of Central formations${foeBit}`
  })
  const extra = unguarded.length > parts.length ? ` (+${unguarded.length - parts.length} more)` : ""
  return `Unguarded Central provinces: ${parts.join("; ")}${extra}.`
}

function queuedTouching(map: GameState, queued: PlayerOrder[], provinceId: string): string {
  const bits: string[] = []
  for (const order of queued) {
    if (order.type === "attack" && (order.from === provinceId || order.target === provinceId)) {
      bits.push(`attack ${provinceLabel(order.from)}→${provinceLabel(order.target)}`)
    } else if (order.type === "move" && order.to === provinceId) {
      bits.push(`move into ${provinceLabel(provinceId)}`)
    } else if (
      (order.type === "fortify" || order.type === "recruit") &&
      order.provinceId === provinceId
    ) {
      bits.push(`${order.type} ${provinceLabel(provinceId)}`)
    }
  }
  void map
  return bits.length ? bits.slice(0, 3).join("; ") : "none"
}

/** One dense GAME_FACTS line per province named in the player's latest question (max 2). */
export function renderQuestionFocusLines(
  map: GameState,
  queued: PlayerOrder[],
  mentionedIds: string[],
  question: string,
): string[] {
  const spec = scenarioSpec(map.scenario)
  const homeId = spec.objectives.find((objective) => objective.side === "home")?.id
  const asksSupply = /supply|starv|cut off|march|odds|attack/i.test(question)
  const lines: string[] = []
  for (const id of mentionedIds.slice(0, 2)) {
    const province = findProvince(map, id)
    if (!province) continue
    const central = factionStrength(province, "central")
    const enemy = factionStrength(province, "russia")
    const garrison =
      province.controller === "central"
        ? central === 0
          ? "empty of Central formations"
          : `${central} Central strength`
        : `${enemy} strength holding it`
    const homeBit = id === homeId ? " home province (must stay Central Powers)" : ""
    const supplyBit =
      asksSupply && province.controller === "central"
        ? province.supply < 30
          ? `; below the supply 30 a march needs`
          : province.supply < CONVERGING_FLANK_MIN_SUPPLY
            ? `; under ${CONVERGING_FLANK_MIN_SUPPLY}, so a converging flank bonus would not count`
            : ""
        : ""
    const foe = strongestFoeNeighbor(map, province)
    const threatBit = foe
      ? ` Threat: ${provinceLabel(foe.province.id)} (${FACTION_LABEL[foe.province.controller]}-held, supply ${foe.province.supply}, ${foe.strength} strength) borders it${
          foe.preview && !foe.preview.empty && Number.isFinite(foe.preview.ratio)
            ? `; its attack preview against the current garrison reads ${formatUiOddsForAdvisor(foe.preview)} for ${FACTION_LABEL[foe.province.controller]}`
            : foe.preview?.empty
              ? `; a march from there would meet an undefended province`
              : ""
        }.`
      : " No enemy neighbor with a marchable garrison borders it."
    lines.push(
      `Question focus: ${provinceLabel(id)} (${id}) — ${FACTION_LABEL[province.controller]}-held${homeBit}; supply ${province.supply}${supplyBit}; fort level ${province.fort}; ${garrison}; ${province.depot === province.controller ? "depot" : "no depot"} here.${threatBit} Queued orders touching ${provinceLabel(id)}: ${queuedTouching(map, queued, id)}.`,
    )
  }
  return lines
}

/** What the last closed fortnight changed: control, battles, rejections (engine record only). */
export function renderSinceLastTurnLine(log: TurnRecord[], mentionedIds: string[] = []): string {
  const last = log[log.length - 1]
  if (!last) {
    return "Since last turn: no fortnight has closed yet; the opening position still stands."
  }
  const parts: string[] = []
  for (const change of last.controlChanges.slice(0, 3)) {
    parts.push(
      `${change.name} passed to ${change.to === "central" ? "the Central Powers" : "Russia"}`,
    )
  }
  for (const resolution of last.resolutions) {
    const battle = resolution.battle
    if (!battle) continue
    const ours = battle.attacker === "central" ? battle.attackerLoss : battle.defenderLoss
    const theirs = battle.attacker === "central" ? battle.defenderLoss : battle.attackerLoss
    const verb =
      battle.attacker === "central"
        ? battle.attackerWon
          ? `took ${provinceLabel(battle.targetId)}`
          : `failed against ${provinceLabel(battle.targetId)}`
        : battle.attackerWon
          ? `Russia took ${provinceLabel(battle.targetId)}`
          : `we held ${provinceLabel(battle.targetId)}`
    parts.push(
      `${battle.attacker === "central" ? "our assault" : "a Russian assault"} from ${battle.origins.map(provinceLabel).join(", ")} ${verb} (losses ours ${ours}, theirs ${theirs})`,
    )
  }
  const rejected = last.resolutions.filter((item) => item.status === "rejected").slice(0, 2)
  for (const item of rejected) {
    parts.push(`rejected order: ${item.summary.replace(/\.$/, "")}`)
  }
  const body = parts.length
    ? parts.join("; ")
    : "no control changes, battles, or rejected orders recorded"
  const mentionedBit = mentionedIds.length
    ? ` Mentioned provinces this turn: ${mentionedIds.map(provinceLabel).join(", ")} — check the chronicle slice for their fortnight lines.`
    : ""
  return `Since last turn (fortnight ${last.turn + 1}, ${last.date}): ${body}.${mentionedBit}`
}

function renderQueuedArrowsLine(map: GameState, queue: QueuedOrder[]): string | null {
  if (!queue.length) return "Queued arrows: none."
  const labels = queue
    .filter((order) => order.kind !== "cancelRecruit")
    .map((order) => formatQueuedOrderLine(map, order))
  if (!labels.length) return null
  const shown = labels.slice(0, 4)
  const extra = labels.length > shown.length ? ` (+${labels.length - shown.length} more)` : ""
  return `Queued arrows (engine board): ${shown.join("; ")}${extra}.`
}

function renderQueuedUiOddsLine(
  map: GameState,
  queued: PlayerOrder[],
  selectedProvinceId?: string | null,
): string | null {
  const attacks = queued.filter(
    (order): order is Extract<PlayerOrder, { type: "attack" }> => order.type === "attack",
  )
  if (!attacks.length) return null

  const focus =
    attacks.find((order) => order.from === selectedProvinceId) ??
    attacks.find((order) => order.target === selectedProvinceId) ??
    attacks[0]!
  const targetId = focus.target
  const target = findProvince(map, targetId)
  if (target?.controller === "central") return null

  const sameTarget = attacks.filter((order) => order.target === targetId)
  const preview =
    sameTarget.length >= 2
      ? combinedEngagementOdds(
          map,
          targetId,
          sameTarget.map((order) => ({ fromId: order.from, unitIds: order.unitIds })),
        )
      : engagementOdds(map, focus.from, targetId, focus.unitIds)
  if (!preview) return null
  return `Queued attack odds (Orders UI): ${provinceLabel(targetId)} — ${formatUiOddsForAdvisor(preview)}.`
}

function focusProvinceIds(
  map: GameState,
  queued: PlayerOrder[],
  selectedProvinceId?: string | null,
): string[] {
  const ids = new Set<string>()
  if (selectedProvinceId) ids.add(selectedProvinceId)
  for (const order of queued) {
    if (order.type === "attack") ids.add(order.from)
    else if (order.type === "fortify" || order.type === "recruit") ids.add(order.provinceId)
    else if (order.type === "move") {
      const located = map.provinces
        .flatMap((province) => province.units.map((unit) => ({ unit, province })))
        .find((row) => row.unit.id === order.unitId)
      if (located) ids.add(located.province.id)
    }
  }
  if (!ids.size) {
    const krakow = map.provinces.find((province) => province.id === "krakow")
    if (krakow?.controller === "central") ids.add("krakow")
  }
  return [...ids]
}

function legalMoveFactLine(
  map: GameState,
  fromId: string,
  queue: QueuedOrder[],
): string | null {
  const from = findProvince(map, fromId)
  if (!from) return null
  const targets = legalTargets(map, fromId, queue)
  const orderAtk = targets.attack.map((id) => provinceLabel(id)).join(", ")
  const orderMove = targets.move.map((id) => provinceLabel(id)).join(", ")
  const blocked = targets.blocked
    .filter((item) => item.reason && item.reason.length < 120)
    .slice(0, 3)
    .map((item) => `${provinceLabel(item.id)} (${item.reason})`)
    .join("; ")
  const bits = [
    `From ${from.name} (supply ${from.supply}, ${from.controller})`,
    orderAtk ? `orderable attack → ${orderAtk}` : null,
    orderMove ? `orderable move → ${orderMove}` : null,
    blocked ? `blocked neighbors → ${blocked}` : null,
    !targets.canOrder && targets.originNote ? targets.originNote : null,
  ].filter(Boolean)
  return bits.join("; ") + "."
}

/**
 * Provinces the player's question is about: named provinces first, then the
 * home objective for "home city" phrasing, then the map selection for deictic
 * follow-ups ("is it safe?", "there?") that name nothing.
 */
export function mentionedProvinceIdsForQuestion(
  map: GameState,
  question: string,
  selectedProvinceId?: string | null,
): string[] {
  const named = collectMentionedProvinceIds(map, question)
  if (named.length) return named
  if (/\bhome(?:\s+(?:city|province))?\b/i.test(question)) {
    const home = scenarioSpec(map.scenario).objectives.find((objective) => objective.side === "home")
    if (home && findProvince(map, home.id)) return [home.id]
  }
  if (selectedProvinceId && findProvince(map, selectedProvinceId) && /\b(?:it|this|there|here)\b/i.test(question)) {
    return [selectedProvinceId]
  }
  return []
}

export function foldDiacritics(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/Ł/g, "L")
    .replace(/ł/g, "l")
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function mentionTexts(question: string): string[] {
  const lower = question.toLowerCase()
  const folded = foldDiacritics(question).toLowerCase()
  return lower === folded ? [lower] : [lower, folded]
}

/** Too generic to resolve a province on token fallback alone (need a full label). */
const GENERIC_LABEL_TOKENS = new Set([
  "central",
  "eastern",
  "east",
  "greater",
  "inner",
  "lesser",
  "lower",
  "north",
  "northern",
  "outer",
  "south",
  "southern",
  "upper",
  "west",
  "western",
])

const boundaryPatternCache = new Map<string, RegExp>()

function boundaryPattern(phrase: string): RegExp {
  const cached = boundaryPatternCache.get(phrase)
  if (cached) return cached
  const body = escapeRegExp(phrase).replace(/\s+/g, "\\s+")
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, "iu")
  boundaryPatternCache.set(phrase, pattern)
  return pattern
}

function fullLabelMentionedInQuestion(question: string, label: string): boolean {
  const trimmed = label.trim()
  if (!trimmed) return false
  const labelForms = [...new Set([trimmed.toLowerCase(), foldDiacritics(trimmed).toLowerCase()])]
  for (const text of mentionTexts(question)) {
    for (const form of labelForms) {
      if (boundaryPattern(form).test(text)) return true
    }
  }
  return false
}

function tokenMentionedInQuestion(question: string, token: string): boolean {
  if (token.length <= 2) return false
  const tokenForms = [...new Set([token.toLowerCase(), foldDiacritics(token).toLowerCase()])]
  for (const text of mentionTexts(question)) {
    for (const form of tokenForms) {
      if (boundaryPattern(form).test(text)) return true
    }
  }
  return false
}

/** Token appears inside another province's full phrase already matched in this question. */
function tokenConsumedByFullLabel(question: string, map: GameState, token: string): boolean {
  const lowerToken = token.toLowerCase()
  for (const province of map.provinces) {
    for (const label of provinceLabels(province)) {
      if (!fullLabelMentionedInQuestion(question, label)) continue
      const words = label
        .toLowerCase()
        .split(/[\s-]+/)
        .filter((part) => part.length > 2)
      if (words.length > 1 && words.includes(lowerToken)) return true
    }
  }
  return false
}

function tokenFallbackMentionedInQuestion(question: string, map: GameState, label: string): boolean {
  const tokens = label
    .toLowerCase()
    .split(/[\s-]+/)
    .filter((part) => part.length > 2)
  const candidates = tokens.length > 0 ? tokens : [label.toLowerCase()]
  return candidates.some((token) => {
    if (GENERIC_LABEL_TOKENS.has(token)) return false
    return !tokenConsumedByFullLabel(question, map, token) && tokenMentionedInQuestion(question, token)
  })
}

export function provinceLabels(province: GameState["provinces"][number]): string[] {
  const catalog = CATALOG_BY_ID[province.id]
  return [...new Set([province.id, province.name, ...(catalog?.aliases ?? [])])]
}

/** Catalog names, ids, and aliases (ASCII fold) mentioned in player text. */
export function collectMentionedProvinceIds(map: GameState, question: string): string[] {
  const fullMatch: string[] = []
  for (const province of map.provinces) {
    if (provinceLabels(province).some((label) => fullLabelMentionedInQuestion(question, label))) {
      fullMatch.push(province.id)
    }
  }
  const uniqueFull = new Set(fullMatch)

  const tokenMatch: string[] = []
  for (const province of map.provinces) {
    if (uniqueFull.has(province.id)) continue
    if (provinceLabels(province).some((label) => tokenFallbackMentionedInQuestion(question, map, label))) {
      tokenMatch.push(province.id)
    }
  }
  return [...new Set([...uniqueFull, ...tokenMatch])]
}

export function provinceIdFromLooseLabel(map: GameState, raw: string): string | null {
  const needle = raw.trim()
  if (!needle) return null
  const mentioned = collectMentionedProvinceIds(map, needle)
  if (mentioned.length === 1) return mentioned[0]!
  if (mentioned.length > 1) {
    const foldedNeedle = foldDiacritics(needle).toLowerCase()
    const exact = mentioned.find((id) => id === needle.toLowerCase() || foldDiacritics(provinceLabel(id)).toLowerCase() === foldedNeedle)
    if (exact) return exact
  }
  for (const province of map.provinces) {
    if (provinceLabels(province).some((label) => fullLabelMentionedInQuestion(needle, label))) {
      return province.id
    }
  }
  for (const province of map.provinces) {
    if (provinceLabels(province).some((label) => tokenFallbackMentionedInQuestion(needle, map, label))) {
      return province.id
    }
  }
  return null
}
