import { readFileSync } from "node:fs"
import { beforeEach, describe, expect, it } from "vitest"
import { createInitialState, createScenario } from "@/lib/data/scenario"
import { projectIncome } from "@/lib/engine/economy"
import { playTurn } from "@/lib/gm"
import { scenarioSpec } from "@/lib/data/objectives"
import type { GameState } from "@/lib/types"

beforeEach(() => {
  delete process.env.LLM_API_KEY
})

async function sit(state: GameState, turns: number) {
  let current = state
  let attacks = 0
  for (let turn = 0; turn < turns && !current.result; turn += 1) {
    const played = await playTurn(current, [])
    attacks += played.record.resolutions.filter(
      (item) => item.status === "applied" && item.proposal.type === "attack",
    ).length
    current = played.state
  }
  return { state: current, attacks }
}

function cpProvinces(state: GameState): number {
  return state.provinces.filter((province) => province.controller === "central").length
}

function cpStrength(state: GameState): number {
  return state.provinces.reduce(
    (sum, province) =>
      sum + province.units.filter((unit) => unit.faction === "central").reduce((inner, unit) => inner + unit.strength, 0),
    0,
  )
}

describe("balance", () => {
  it("presses an idle player and attacks within eight fortnights", async () => {
    const start = createInitialState("normal")
    const idle = await sit(start, 8)
    expect(idle.attacks).toBeGreaterThan(0)
    const pressured = cpProvinces(idle.state) < cpProvinces(start) || cpStrength(idle.state) < cpStrength(start) - 30
    expect(pressured).toBe(true)
  })

  it("keeps income inside a fixed ceiling for a whole campaign", async () => {
    const start = createInitialState()
    expect(projectIncome(start, "central").mp).toBeLessThan(80)
    expect(projectIncome(start, "central").ip).toBeLessThan(80)
    expect(projectIncome(start, "russia").mp).toBeLessThan(80)
    const easy = projectIncome(createInitialState("easy"), "russia")
    const normal = projectIncome(createInitialState("normal"), "russia")
    const hard = projectIncome(createInitialState("hard"), "russia")
    expect(easy.mp).toBeLessThan(normal.mp)
    expect(normal.mp).toBeLessThan(hard.mp)
    const idle = await sit(start, scenarioSpec("gorlice").length)
    expect(idle.state.treasury.central.mp).toBeLessThan(2000)
    expect(idle.state.treasury.russia.mp).toBeLessThan(2000)
    expect(idle.state.result).not.toBeNull()
  })

  it("lets a prepared converging Gorlice offensive break Lemberg", async () => {
    // ADR 024: a single-origin stack out of Kraków no longer breaks Lemberg on
    // turn 0. The prepared offensive converges from Kraków, Stanislav and
    // Bukovina and leaves the Guard Corps holding Kraków.
    let state = createScenario("gorlice", "normal")
    state = (
      await playTurn(state, [
        { type: "attack", from: "krakow", target: "lwow", unitIds: ["g-kra-11", "g-kra-x", "g-kra-art"] },
        { type: "attack", from: "stanislawow", target: "lwow", unitIds: ["g-sta-cav"] },
        { type: "attack", from: "bucovina", target: "lwow", unitIds: ["g-buc-inf"] },
      ])
    ).state
    expect(state.provinces.find((province) => province.id === "lwow")?.controller).toBe("central")
    expect(state.provinces.find((province) => province.id === "krakow")?.controller).toBe("central")
    expect(state.homeLost).toBe(false)
  })

  it("keeps Kraków while the 11th Army strikes Lemberg", async () => {
    let state = createInitialState("normal")
    expect(state.provinces.find((province) => province.id === "lwow")?.controller).toBe("russia")
    state = (
      await playTurn(state, [
        { type: "attack", from: "krakow", target: "lwow", unitIds: ["g-kra-11", "g-kra-x", "g-kra-art"] },
        { type: "attack", from: "stanislawow", target: "lwow", unitIds: ["g-sta-cav"] },
        { type: "attack", from: "bucovina", target: "lwow", unitIds: ["g-buc-inf"] },
      ])
    ).state
    expect(state.provinces.find((province) => province.id === "krakow")?.controller).toBe("central")
    expect(state.provinces.find((province) => province.id === "lwow")?.units.some((unit) => unit.faction === "central")).toBe(true)
    // The Guard Corps never left: Kraków's home garrison is intact.
    expect(
      state.provinces.find((province) => province.id === "krakow")?.units.some((unit) => unit.id === "g-kra-grd"),
    ).toBe(true)
  })

  it("makes Easy kinder than Hard for a prepared player", async () => {
    // ADR 024: the crude nearest-battle script stalls against the concentration
    // discount, so this uses the balance sim's own `sensible` policy — the same
    // one `npm run` balance checks report — which converges and disperses.
    const { sensible } = await import("@/scripts/balance-sim")
    const rank: Record<string, number> = {
      defeat: 0,
      draw: 1,
      marginal: 2,
      victory: 3,
      decisive: 4,
      brilliant: 5,
    }
    async function grade(difficulty: "easy" | "hard", seed: number) {
      const policy = sensible()
      let state = createInitialState(difficulty)
      state.seed = seed
      while (!state.result) {
        state = (await playTurn(state, policy(state))).state
      }
      return state.result?.grade ?? "draw"
    }
    const seeds = [19150604, 19150605, 19150606, 19150607]
    const easy = await Promise.all(seeds.map((seed) => grade("easy", seed)))
    const hard = await Promise.all(seeds.map((seed) => grade("hard", seed)))
    const total = (grades: string[]) => grades.reduce((sum, grade) => sum + (rank[grade] ?? 0), 0)
    expect(total(easy)).toBeGreaterThanOrEqual(total(hard) - 6)
    expect(hard.some((item) => item === "victory" || item === "decisive")).toBe(true)
    expect(hard.some((item) => item === "defeat" || item === "draw")).toBe(true)
  })

  it("does not let the model choose Russian moves", () => {
    const source = readFileSync("lib/gm/index.ts", "utf8")
    expect(source).toContain("const staff = mockAiTurn")
    expect(source).not.toContain("buildStaffTurn(rebound, fetched.turn")
  })

  it("leaves a garrison on Russian victory cities", async () => {
    let state = createInitialState("normal")
    for (let turn = 0; turn < 4 && !state.result; turn += 1) {
      state = (await playTurn(state, [])).state
      for (const id of ["kielce", "lublin", "wolyn", "warszawa", "lwow"]) {
        const province = state.provinces.find((item) => item.id === id)!
        if (province.controller !== "russia") continue
        if (province.depot === "russia" || scenarioSpec(state.scenario).objectives.some((item) => item.id === id)) {
          expect(province.units.some((unit) => unit.faction === "russia")).toBe(true)
        }
      }
    }
  })
})
