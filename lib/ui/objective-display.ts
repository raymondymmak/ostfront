import { availableVictoryPoints } from "@/lib/engine/victory"
import { scenarioSpec, type ScenarioSpec } from "@/lib/data/objectives"
import type { GameState, ScenarioId } from "@/lib/types"

export type ObjectiveDisplay = {
  provinceId: string
  vp: number
  side: "eastern" | "home"
  /** Eastern objectives are the only ones counted in the HUD ★ VP score. */
  countsTowardScore: boolean
  label: string
}

/**
 * Single display source for objective badges. Home objectives (Kraków) are
 * shown as cities to defend, never as score VP, so the badge can never
 * contradict the `captured/available` scoreboard (eastern VP only, 9 total).
 */
export function objectiveDisplay(
  scenario: ScenarioId | undefined,
  provinceId: string,
  available?: number,
): ObjectiveDisplay | null {
  const spec = scenarioSpec(scenario)
  const objective = spec.objectives.find((item) => item.id === provinceId)
  if (!objective) return null
  const total = available ?? spec.objectives.filter((i) => i.side === "eastern").reduce((s, i) => s + i.vp, 0)
  const countsTowardScore = objective.side === "eastern"
  return {
    provinceId,
    vp: objective.vp,
    side: objective.side,
    countsTowardScore,
    label: countsTowardScore
      ? `★ ${objective.vp} VP`
      : `Home city ★ ${objective.vp} · defended, not in the ${total} VP score`,
  }
}

/** VP that counts toward the scoreboard (eastern only); 0 for home/none. */
export function scoreObjectiveValue(scenario: ScenarioId | undefined, provinceId: string): number {
  const display = objectiveDisplay(scenario, provinceId)
  return display?.countsTowardScore ? display.vp : 0
}

export function scoreObjectiveValueForState(state: GameState, provinceId: string): number {
  return scoreObjectiveValue(state.scenario, provinceId)
}

export function availableScoreVp(spec: ScenarioSpec, state?: GameState): number {
  return state ? availableVictoryPoints(state) : spec.objectives.filter((i) => i.side === "eastern").reduce((s, i) => s + i.vp, 0)
}
