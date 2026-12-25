import { scenarioSpec } from "@/lib/data/objectives"
import { listedStrength } from "@/lib/engine/echelon"
import { findProvince } from "@/lib/engine/turn"
import { centralEncirclementRiskIds } from "@/lib/ui/encirclement-risk"
import type { GameState } from "@/lib/types"

export type FrontEmphasis = {
  /** Contact-line provinces: held side faces a hostile neighbor with troops in play. */
  frontIds: string[]
  /** Central provinces that look likely to lose ground: outmatched at the front or cut-off risk. */
  threatIds: string[]
  /** Next eastern objective still to take (nearest par turn), if any. */
  objectiveId: string | null
}

function adjacentEnemyStrength(state: GameState, provinceId: string, enemy: string): number {
  const province = findProvince(state, provinceId)
  if (!province) return 0
  let total = 0
  for (const neighborId of province.neighbors) {
    const neighbor = findProvince(state, neighborId)
    if (!neighbor || neighbor.controller !== enemy) continue
    total += listedStrength(neighbor.units.filter((u) => u.faction === enemy))
  }
  return total
}

/**
 * Where the eye should drift as the campaign moves: the live contact line,
 * Central provinces under real pressure, and the next objective due.
 * UI-only emphasis (borders/labels data attributes); fills, lenses, and
 * drag behaviour are untouched. Engine values are consumed as-is.
 */
export function frontEmphasis(state: GameState): FrontEmphasis {
  const frontIds: string[] = []
  const threatIds: string[] = []
  const risk = new Set(centralEncirclementRiskIds(state))

  for (const province of state.provinces) {
    const enemy = province.controller === "central" ? "russia" : "central"
    const hasEnemyNeighbor = province.neighbors.some(
      (id) => findProvince(state, id)?.controller === enemy,
    )
    if (!hasEnemyNeighbor) continue
    const ownStrength = listedStrength(province.units)
    const enemyStrength = adjacentEnemyStrength(state, province.id, enemy)
    // A quiet border with no troops on either side is not the front.
    if (ownStrength === 0 && enemyStrength === 0) continue
    frontIds.push(province.id)
    if (province.controller !== "central") continue
    const outmatched = enemyStrength > ownStrength && enemyStrength > 0
    const starved = province.supply < 30 && ownStrength > 0
    if (outmatched || starved || risk.has(province.id)) threatIds.push(province.id)
  }

  const spec = scenarioSpec(state.scenario)
  const pending = spec.objectives
    .filter((o) => o.side === "eastern")
    .filter((o) => findProvince(state, o.id)?.controller !== "central")
    .sort((a, b) => (a.parTurn ?? 99) - (b.parTurn ?? 99) || a.id.localeCompare(b.id))

  return {
    frontIds: [...new Set(frontIds)].sort(),
    threatIds: [...new Set(threatIds)].sort(),
    objectiveId: pending[0]?.id ?? null,
  }
}
