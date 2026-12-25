import { scenarioDate } from "@/lib/format"
import { scenarioSpec, type Objective, type ScenarioSpec } from "@/lib/data/objectives"
import type { CampaignGrade, CampaignResult, GameState, Province } from "@/lib/types"

const GRADE_LABEL: Record<CampaignGrade, string> = {
  brilliant: "Brilliant",
  decisive: "Decisive",
  victory: "Victory",
  marginal: "Marginal",
  draw: "Draw",
  defeat: "Defeat",
}

export function gradeLabel(grade: CampaignGrade): string {
  return GRADE_LABEL[grade]
}

export function easternObjectives(spec: ScenarioSpec): Objective[] {
  return spec.objectives.filter((item) => item.side === "eastern")
}

export function homeObjectives(spec: ScenarioSpec): Objective[] {
  return spec.objectives.filter((item) => item.side === "home")
}

function provinceOf(state: GameState, id: string): Province | undefined {
  return state.provinces.find((province) => province.id === id)
}

export function capturedVictoryPoints(state: GameState): number {
  const spec = scenarioSpec(state.scenario)
  return easternObjectives(spec).reduce((sum, objective) => {
    const province = provinceOf(state, objective.id)
    return sum + (province?.controller === "central" ? objective.vp : 0)
  }, 0)
}

export function availableVictoryPoints(state: GameState): number {
  return easternObjectives(scenarioSpec(state.scenario)).reduce((sum, item) => sum + item.vp, 0)
}

export function homeCitiesHeldByRussia(state: GameState): Objective[] {
  return homeObjectives(scenarioSpec(state.scenario)).filter((objective) => {
    const province = provinceOf(state, objective.id)
    return province?.controller === "russia"
  })
}

export type Standing = {
  grade: CampaignGrade
  captured: number
  available: number
  next: { name: string; date: string; overdue: boolean } | null
}

/** The grade the campaign would earn if it ended this fortnight. */
export function standing(state: GameState): Standing {
  const spec = scenarioSpec(state.scenario)
  const captured = capturedVictoryPoints(state)
  const available = availableVictoryPoints(state)
  const homes = homeCitiesHeldByRussia(state)
  let grade: CampaignGrade
  if (homes.length >= 2 || (state.turn >= spec.length - 1 && homes.length >= 1)) {
    grade = "defeat"
  } else if (brilliant(state, spec)) {
    grade = "brilliant"
  } else if (captured >= spec.decisive && homes.length === 0) {
    grade = "decisive"
  } else if (captured >= spec.victory) {
    grade = "victory"
  } else if (captured >= spec.marginal) {
    grade = "marginal"
  } else {
    grade = "draw"
  }
  return { grade, captured, available, next: nextDeadline(state, spec) }
}

function brilliant(state: GameState, spec: ScenarioSpec): boolean {
  if (state.homeLost || homeCitiesHeldByRussia(state).length > 0) return false
  return easternObjectives(spec).every((objective) => {
    const province = provinceOf(state, objective.id)
    if (province?.controller !== "central") return false
    const taken = state.capturedOn[objective.id]
    if (objective.parTurn === undefined) return taken !== undefined
    return taken !== undefined && taken <= objective.parTurn
  })
}

function nextDeadline(
  state: GameState,
  spec: ScenarioSpec,
): Standing["next"] {
  const pending = easternObjectives(spec)
    .filter((objective) => objective.parTurn !== undefined)
    .filter((objective) => provinceOf(state, objective.id)?.controller !== "central")
    .sort((a, b) => a.parTurn! - b.parTurn!)
  const next = pending[0]
  if (!next || next.parTurn === undefined) return null
  const province = provinceOf(state, next.id)
  return {
    name: province?.name ?? next.id,
    date: scenarioDate(spec.id, next.parTurn),
    overdue: state.turn > next.parTurn,
  }
}

/**
 * Monotonic score bands (ADR 024): every grade occupies a fixed, non-overlapping
 * band, so a defeat can never outscore a draw and a draw never outscores a
 * marginal result. Within a band the score still moves with victory points
 * held, how early the campaign closed, and Central Powers strength lost.
 */
export const GRADE_SCORE_BANDS: Record<
  CampaignGrade,
  { base: number; min: number; max: number }
> = {
  defeat: { base: -250, min: -400, max: -101 },
  draw: { base: 0, min: -100, max: 199 },
  marginal: { base: 250, min: 200, max: 399 },
  victory: { base: 450, min: 400, max: 599 },
  decisive: { base: 700, min: 600, max: 899 },
  brilliant: { base: 1000, min: 900, max: 1300 },
}

export const SCORE_PER_VP = 10
export const SCORE_PER_SPARE_FORTNIGHT = 15
export const SCORE_CASUALTY_PENALTY_CAP = 90

export type ScoreBreakdown = {
  grade: CampaignGrade
  gradeBase: number
  victoryPointBonus: number
  speedBonus: number
  casualtyPenalty: number
  /** Raw base+bonuses−penalty before band clamping. */
  raw: number
  score: number
  clamped: boolean
}

export function scoreBreakdown(
  state: GameState,
  grade: CampaignGrade,
  captured: number,
): ScoreBreakdown {
  const spec = scenarioSpec(state.scenario)
  const spare = Math.max(0, spec.length - 1 - state.turn)
  const band = GRADE_SCORE_BANDS[grade]
  const victoryPointBonus = captured * SCORE_PER_VP
  const speedBonus = spare * SCORE_PER_SPARE_FORTNIGHT
  const casualtyPenalty = Math.min(
    SCORE_CASUALTY_PENALTY_CAP,
    Math.round(state.cpStrengthLost / 5),
  )
  const raw = band.base + victoryPointBonus + speedBonus - casualtyPenalty
  const score = Math.max(band.min, Math.min(band.max, raw))
  return {
    grade,
    gradeBase: band.base,
    victoryPointBonus,
    speedBonus,
    casualtyPenalty,
    raw,
    score,
    clamped: score !== raw,
  }
}

export function scoreResult(
  state: GameState,
  grade: CampaignGrade,
  captured: number,
): number {
  return scoreBreakdown(state, grade, captured).score
}

/** One-line arithmetic shown in the chronicle campaign-end line. */
export function describeScore(
  state: GameState,
  grade: CampaignGrade,
  captured: number,
): string {
  const parts = scoreBreakdown(state, grade, captured)
  const band = GRADE_SCORE_BANDS[grade]
  const clampNote = parts.clamped ? ` (held inside the ${grade} band ${band.min}…${band.max})` : ""
  return (
    `Score ${parts.score} (${gradeLabel(grade)} base ${parts.gradeBase}, ` +
    `+${parts.victoryPointBonus} victory points, +${parts.speedBonus} for closing early, ` +
    `−${parts.casualtyPenalty} for strength lost${clampNote}).`
  )
}

export type HomeCityWarning = {
  provinceId: string
  name: string
  level: "lost" | "threatened"
  message: string
}

/**
 * Home-city warnings (ADR 024): a fallen home city is reported the moment it
 * matters — not only on the end screen — and a thinly held one is flagged
 * before Russia can take it.
 */
export function homeCityWarnings(state: GameState): HomeCityWarning[] {
  const spec = scenarioSpec(state.scenario)
  const warnings: HomeCityWarning[] = []
  for (const objective of homeObjectives(spec)) {
    const province = provinceOf(state, objective.id)
    if (!province) continue
    if (province.controller === "russia") {
      warnings.push({
        provinceId: objective.id,
        name: province.name,
        level: "lost",
        message:
          `${province.name} has fallen to Russia. Retake it before the campaign closes ` +
          `(${scenarioDate(spec.id, spec.length - 1)}) or the campaign ends in defeat; ` +
          `a Brilliant is no longer possible.`,
      })
      continue
    }
    const held = province.units
      .filter((unit) => unit.faction === province.controller)
      .reduce((sum, unit) => sum + unit.strength, 0)
    if (province.controller === "central" && held < 36) {
      warnings.push({
        provinceId: objective.id,
        name: province.name,
        level: "threatened",
        message:
          `${province.name} is thinly held (${held} strength). If Russia takes and holds ` +
          `your home city at the close, the campaign is a defeat — leave a garrison there.`,
      })
    }
  }
  return warnings
}

/**
 * Called at the end of a fortnight, before the turn index advances.
 * Sudden death and capitulation can end the war early.
 */
export function decideFortnight(state: GameState): CampaignResult | null {
  if (state.result) return state.result
  const spec = scenarioSpec(state.scenario)
  const captured = capturedVictoryPoints(state)
  const available = availableVictoryPoints(state)
  const homes = homeCitiesHeldByRussia(state)
  const allEastern = easternObjectives(spec).every(
    (objective) => provinceOf(state, objective.id)?.controller === "central",
  )

  if (homes.length >= 2) {
    return finish(state, "defeat", captured, available, true, "Austria-Hungary sues for peace. Russia holds two of the home cities.")
  }
  if (allEastern && homes.length === 0) {
    const grade = brilliant(state, spec) ? "brilliant" : "decisive"
    return finish(
      state,
      grade,
      captured,
      available,
      false,
      grade === "brilliant"
        ? "Every objective fell on time, and the home cities held."
        : "Russia has lost every eastern objective.",
    )
  }
  if (state.turn < spec.length - 1) return null
  if (homes.length >= 1) {
    const names = homes
      .map((objective) => provinceOf(state, objective.id)?.name ?? objective.id)
      .join(", ")
    return finish(state, "defeat", captured, available, false, `Russia holds ${names} when the campaign closes.`)
  }
  const now = standing(state)
  const reason =
    now.grade === "brilliant"
      ? "Every objective fell on time, and the home cities held."
      : now.grade === "decisive"
        ? `${captured} victory points, and the home cities held.`
        : now.grade === "victory"
          ? `${captured} victory points by the last fortnight.`
          : now.grade === "marginal"
            ? `${captured} victory points. The campaign is a marginal success.`
            : `${captured} victory points. Not enough for a victory.`
  return finish(state, now.grade, captured, available, false, reason)
}

function finish(
  state: GameState,
  grade: CampaignGrade,
  captured: number,
  available: number,
  sudden: boolean,
  reason: string,
): CampaignResult {
  return {
    grade,
    score: scoreResult(state, grade, captured),
    reason,
    captured,
    available,
    sudden,
  }
}

export function noteCaptures(state: GameState): void {
  const spec = scenarioSpec(state.scenario)
  for (const objective of easternObjectives(spec)) {
    const province = provinceOf(state, objective.id)
    if (province?.controller === "central" && state.capturedOn[objective.id] === undefined) {
      state.capturedOn[objective.id] = state.turn
    }
  }
  if (homeCitiesHeldByRussia(state).length > 0) state.homeLost = true
}
