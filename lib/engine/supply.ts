import { listedStrength } from "@/lib/engine/echelon"
import { clamp } from "@/lib/format"
import type { Faction, Province, Terrain } from "@/lib/types"

export const TERRAIN_ENTER_COST: Record<Terrain, number> = {
  plains: 3,
  urban: 2,
  forest: 4,
  marsh: 6,
  mountain: 5,
}

export const RAIL_EDGE_COST = 1
export const SUPPLY_FALLOFF = 11

/** Maximum fighting strength a province can feed at full network supply. */
export const TERRAIN_SUPPLY_CAPACITY: Record<Terrain, number> = {
  plains: 44,
  urban: 62,
  forest: 40,
  marsh: 36,
  mountain: 32,
}

export const DEPOT_CAPACITY_BONUS = 34
export const RAIL_CAPACITY_BONUS = 6
/** Converging attacks only earn the flank bonus when every prong marches at this attack supply or higher. */
export const CONVERGING_FLANK_MIN_SUPPLY = 60
/** Attacks from an overcrowded depot still draw at least this fraction of network supply. */
export const DEPOT_ATTACK_SUPPLY_FLOOR = 0.72

export type SupplyCapacityNote = {
  provinceId: string
  name: string
  baseSupply: number
  effectiveSupply: number
  capacity: number
  garrisonStrength: number
}

export function provinceSupplyCapacity(
  province: Pick<Province, "terrain" | "depot" | "controller" | "rail">,
): number {
  let capacity = TERRAIN_SUPPLY_CAPACITY[province.terrain]
  if (province.depot === province.controller) capacity += DEPOT_CAPACITY_BONUS
  capacity += province.rail.length * RAIL_CAPACITY_BONUS
  return capacity
}

export function garrisonStrengthInProvince(province: Province): number {
  return listedStrength(province.units.filter((unit) => unit.faction === province.controller))
}

/** When garrison strength exceeds capacity, every formation there fights at scaled supply. */
export function effectiveSupplyFromBase(baseSupply: number, capacity: number, garrisonStrength: number): number {
  if (garrisonStrength <= 0 || garrisonStrength <= capacity) {
    return clamp(Math.round(baseSupply), 0, 100)
  }
  const scaled = baseSupply * (capacity / garrisonStrength)
  return clamp(Math.round(scaled), 0, 100)
}

/** Supply factor for defenders holding a province (network line, not capacity-scaled). */
export function defenderSupplyInProvince(province: Pick<Province, "supply" | "networkSupply">): number {
  return province.networkSupply ?? province.supply
}

/**
 * Attack power uses capacity-scaled effective supply on the map.
 * Your own depot still issues bulk rations: attacks launched from a depot never
 * march below 72% of that province's network supply, even when the map shows overcrowding.
 * Stavka and the advisor read odds through this helper; live assaults use
 * `assaultSupplyFromProvince` below (ADR 023), so this preview helper is unchanged.
 */
export function attackerSupplyFromProvince(province: Province): number {
  const network = province.networkSupply ?? province.supply
  if (province.depot === province.controller) {
    return Math.max(province.supply, Math.round(network * DEPOT_ATTACK_SUPPLY_FLOOR))
  }
  return province.supply
}

/**
 * Supply a live assault actually marches at (ADR 023): the depot bulk-ration
 * floor only covers the garrison the province can feed. Once strength exceeds
 * capacity the floor is scaled by capacity ÷ garrison, so massing extra corps
 * in one depot province no longer marches at full depot rates. Deliberately
 * separate from `attackerSupplyFromProvince` so Stavka's own threat maths and
 * the advisor's read of the board keep their existing inputs.
 */
export function assaultSupplyFromProvince(province: Province): number {
  const network = province.networkSupply ?? province.supply
  if (province.depot === province.controller) {
    const garrison = garrisonStrengthInProvince(province)
    const capacity = provinceSupplyCapacity(province)
    const fedShare = garrison > 0 ? Math.min(1, capacity / garrison) : 1
    const floor = Math.round(network * DEPOT_ATTACK_SUPPLY_FLOOR * fedShare)
    return Math.max(province.supply, floor)
  }
  return province.supply
}

/**
 * Concentration discount (ADR 023): fighting strength a single launch province
 * sends into one assault beyond what that province can feed counts at reduced
 * weight. Splitting the same strength across several launch provinces (a
 * pincer) is not discounted, because each prong draws on its own capacity.
 */
export const CONCENTRATION_EXCESS_WEIGHT = 0.3

export function concentrationFactor(attackingStrength: number, originCapacity: number): number {
  if (attackingStrength <= 0 || originCapacity <= 0 || attackingStrength <= originCapacity) {
    return 1
  }
  const excess = attackingStrength - originCapacity
  return (originCapacity + excess * CONCENTRATION_EXCESS_WEIGHT) / attackingStrength
}

/** Why a province sits below the march floor: too many mouths, or no road home. */
export type SupplyDiagnosis = {
  cause: "crowded" | "cut-off"
  effectiveSupply: number
  networkSupply: number
  capacity: number
  garrisonStrength: number
}

export function diagnoseSupply(province: Province): SupplyDiagnosis {
  const networkSupply = province.networkSupply ?? province.supply
  return {
    // A healthy network line with a starving effective figure means the
    // garrison itself is the problem; a broken network line means convoys
    // cannot reach the province at all.
    cause: networkSupply < 30 ? "cut-off" : "crowded",
    effectiveSupply: province.supply,
    networkSupply,
    capacity: provinceSupplyCapacity(province),
    garrisonStrength: garrisonStrengthInProvince(province),
  }
}

export function describeSupplyProblem(province: Province): string {
  const diagnosis = diagnoseSupply(province)
  if (diagnosis.cause === "cut-off") {
    return (
      `${province.name} is cut off: network supply ${diagnosis.networkSupply} < 30 ` +
      `(no working route to a friendly depot). Fall back toward better-supplied provinces or retake a linking province.`
    )
  }
  return (
    `${province.name} is overcrowded: ${diagnosis.garrisonStrength} strength against feeding ` +
    `capacity ${diagnosis.capacity} (network supply ${diagnosis.networkSupply}). Disperse the stack or fall back to better-supplied provinces.`
  )
}

/** Short cause tag for hover lines, e.g. `Supply 22 < 30 · crowded`. */
export function supplyCauseTag(province: Province): string {
  return diagnoseSupply(province).cause === "cut-off" ? "cut off" : "crowded"
}

/**
 * Fall-back attrition (ADR 023): a formation leaving a province below supply 30
 * for a better-supplied one straggles. The loss never drops a formation below
 * fighting minimum strength here; morale pays the rest of the bill.
 */
export const FALLBACK_ATTRITION_FRACTION = 0.12
export const FALLBACK_MORALE_COST = -4

export function fallbackAttritionLoss(strength: number): number {
  if (strength <= 5) return 0
  return Math.min(Math.round(strength * FALLBACK_ATTRITION_FRACTION), strength - 5)
}

/**
 * When several provinces strike together, a starved prong drags the whole assault:
 * pooled attack supply is the worst launch supply among prongs, then scaled down if
 * the combined column exceeds what the objective province can feed (capacity ÷ garrison+attackers).
 */
export function convergingAttackerSupply(
  target: Province,
  prongs: { from: Province; attackerStrength: number }[],
): number {
  if (prongs.length <= 1) {
    return assaultSupplyFromProvince(prongs[0]?.from ?? target)
  }
  const worst = Math.min(...prongs.map((prong) => assaultSupplyFromProvince(prong.from)))
  const incoming = prongs.reduce((sum, prong) => sum + prong.attackerStrength, 0)
  const garrison = garrisonStrengthInProvince(target)
  const feed = provinceSupplyCapacity(target)
  const choke =
    incoming + garrison > 0 ? Math.min(1, feed / (garrison + incoming)) : 1
  return clamp(Math.round(worst * choke), 0, 100)
}

export function applyProvinceSupplyCapacity(province: Province, baseSupply: number): SupplyCapacityNote | null {
  const garrisonStrength = garrisonStrengthInProvince(province)
  const capacity = provinceSupplyCapacity(province)
  const effectiveSupply = effectiveSupplyFromBase(baseSupply, capacity, garrisonStrength)
  province.networkSupply = clamp(Math.round(baseSupply), 0, 100)
  province.supply = effectiveSupply
  if (garrisonStrength <= capacity) return null
  return {
    provinceId: province.id,
    name: province.name,
    baseSupply: clamp(Math.round(baseSupply), 0, 100),
    effectiveSupply,
    capacity,
    garrisonStrength,
  }
}

export type SupplyNode = {
  id: string
  controller: Faction
  terrain: Terrain
  depot: Faction | null
  supplyModifier: number
}

export type SupplyLink = {
  a: string
  b: string
  rail: boolean
}

/**
 * Multi-source Dijkstra per faction. Depots are sources only when controlled
 * by the faction they belong to. Enemy provinces are not traversed. Rail edges
 * cost 1; a road costs the terrain of the province being entered.
 * Supply is 100 − path cost × 11, plus the province modifier, clamped 0–100.
 */
export function computeSupply(
  nodes: SupplyNode[],
  links: SupplyLink[],
): Record<string, number> {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const result: Record<string, number> = {}

  for (const faction of ["central", "russia"] as const) {
    const owned = nodes.filter((node) => node.controller === faction)
    const ownedIds = new Set(owned.map((node) => node.id))
    const adj = new Map<string, { to: string; cost: number }[]>()
    for (const id of ownedIds) adj.set(id, [])

    for (const link of links) {
      const a = byId.get(link.a)
      const b = byId.get(link.b)
      if (!a || !b) continue
      if (!ownedIds.has(a.id) || !ownedIds.has(b.id)) continue
      const costAB = link.rail ? RAIL_EDGE_COST : TERRAIN_ENTER_COST[b.terrain]
      const costBA = link.rail ? RAIL_EDGE_COST : TERRAIN_ENTER_COST[a.terrain]
      adj.get(a.id)?.push({ to: b.id, cost: costAB })
      adj.get(b.id)?.push({ to: a.id, cost: costBA })
    }

    const sources = owned
      .filter((node) => node.depot === faction)
      .map((node) => node.id)
    const dist = dijkstra(
      sources,
      adj,
      owned.map((node) => node.id),
    )

    for (const node of owned) {
      const base =
        dist[node.id] === Infinity ? 0 : 100 - dist[node.id] * SUPPLY_FALLOFF
      result[node.id] = clamp(Math.round(base + node.supplyModifier), 0, 100)
    }
  }

  return result
}

export function dijkstra(
  sources: string[],
  adj: Map<string, { to: string; cost: number }[]>,
  nodeIds: string[],
): Record<string, number> {
  const dist: Record<string, number> = {}
  for (const id of nodeIds) dist[id] = Infinity
  for (const id of sources) {
    if (id in dist) dist[id] = 0
  }

  const used = new Set<string>()
  for (;;) {
    let current: string | null = null
    let best = Infinity
    for (const id of nodeIds) {
      if (!used.has(id) && dist[id] < best) {
        best = dist[id]
        current = id
      }
    }
    if (current === null || best === Infinity) break
    used.add(current)
    for (const edge of adj.get(current) ?? []) {
      const next = dist[current] + edge.cost
      if (next < dist[edge.to]) dist[edge.to] = next
    }
  }
  return dist
}

export function decaySupplyModifier(modifier: number): number {
  if (modifier > 0) return Math.max(0, modifier - 10)
  if (modifier < 0) return Math.min(0, modifier + 10)
  return 0
}
