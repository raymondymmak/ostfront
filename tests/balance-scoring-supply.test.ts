import { describe, expect, it } from "vitest"
import { applySupply, createInitialState } from "@/lib/data/scenario"
import { concentrationFactor, CONCENTRATION_EXCESS_WEIGHT } from "@/lib/engine/supply"
import { combinedEngagementOdds, engagementOdds, resolveTurn } from "@/lib/engine/turn"
import {
  describeScore,
  GRADE_SCORE_BANDS,
  homeCityWarnings,
  scoreBreakdown,
  scoreResult,
} from "@/lib/engine/victory"
import { playTurn } from "@/lib/gm"
import { queuedOrderRiskNotes } from "@/lib/ui/order-warnings"
import { playerOrdersToQueued } from "@/lib/orders"
import type { CampaignGrade, GameState } from "@/lib/types"

const GRADE_ORDER: CampaignGrade[] = [
  "defeat",
  "draw",
  "marginal",
  "victory",
  "decisive",
  "brilliant",
]

function province(state: GameState, id: string) {
  return state.provinces.find((item) => item.id === id)!
}

describe("monotonic scoring (ADR 024)", () => {
  it("never lets a lower grade outscore a higher one", () => {
    for (const captured of [0, 1, 2, 4, 7, 9]) {
      for (const turn of [0, 2, 5]) {
        for (const lost of [0, 20, 200, 600]) {
          const state = createInitialState()
          state.turn = turn
          state.cpStrengthLost = lost
          const scores = GRADE_ORDER.map((grade) => scoreResult(state, grade, captured))
          for (let i = 1; i < scores.length; i++) {
            expect(scores[i]).toBeGreaterThan(scores[i - 1]!)
          }
          for (const grade of GRADE_ORDER) {
            const band = GRADE_SCORE_BANDS[grade]
            const score = scoreResult(state, grade, captured)
            expect(score).toBeGreaterThanOrEqual(band.min)
            expect(score).toBeLessThanOrEqual(band.max)
          }
        }
      }
    }
  })

  it("removes the defeat-over-draw inversion from the playtest numbers", () => {
    // Playtest: a defeat holding Lemberg scored 395 while an idle draw scored -2.
    const defeatState = createInitialState()
    defeatState.turn = 5
    defeatState.cpStrengthLost = 47
    const defeat = scoreResult(defeatState, "defeat", 4)

    const drawState = createInitialState()
    drawState.turn = 5
    drawState.cpStrengthLost = 20
    const draw = scoreResult(drawState, "draw", 0)

    expect(defeat).toBeLessThan(draw)
    expect(defeat).toBeLessThan(0)
    expect(describeScore(defeatState, "defeat", 4)).toMatch(/Score -219/)
    expect(scoreBreakdown(drawState, "draw", 0).score).toBe(-4)
  })

  it("gives an idle campaign no free advantage over fighting", async () => {
    let state = createInitialState("normal")
    while (!state.result) {
      state = (await playTurn(state, [])).state
    }
    expect(state.result?.grade).toBe("draw")
    expect(state.result!.score).toBeLessThan(GRADE_SCORE_BANDS.marginal.min)
    // Doing nothing still finishes below every winning grade.
    const fought = createInitialState()
    fought.turn = 5
    expect(scoreResult(fought, "marginal", 2)).toBeGreaterThan(state.result!.score)
  })
})

describe("concentration discount (ADR 024)", () => {
  it("discounts only the strength above what the launch province can feed", () => {
    expect(concentrationFactor(100, 120)).toBe(1)
    expect(concentrationFactor(200, 120)).toBeCloseTo((120 + 80 * CONCENTRATION_EXCESS_WEIGHT) / 200)
    expect(concentrationFactor(200, 120)).toBeLessThan(1)
  })

  it("makes the turn-0 Kraków all-in unable to take Lemberg on any die", () => {
    const allInIds = ["g-kra-11", "g-kra-x", "g-kra-grd", "g-kra-art"]
    for (const seed of [19150502, 1000, 424242, 777]) {
      const state = createInitialState("normal")
      state.seed = seed
      const preview = engagementOdds(state, "krakow", "lwow", allInIds)!
      // Best possible roll (1.17) still loses: turn 0 cannot win outright.
      expect(preview.ratio * 1.17).toBeLessThan(1)
      // Resolve without Stavka: seeded openings can march Lemberg's garrison
      // out the same fortnight, which is a different board than the preview.
      const played = resolveTurn(state, {
        narration: "",
        proposals: [{ type: "attack", from: "krakow", target: "lwow", units: allInIds }],
        events: [],
        diplomacy: [],
      })
      expect(province(played.state, "lwow").controller).toBe("russia")
    }
  })

  it("keeps the prepared converging attack stronger than the single-origin stack", () => {
    const state = createInitialState("normal")
    const single = engagementOdds(state, "krakow", "lwow", ["g-kra-11", "g-kra-x", "g-kra-art"])!
    const converging = combinedEngagementOdds(state, "lwow", [
      { fromId: "krakow", unitIds: ["g-kra-11", "g-kra-x", "g-kra-art"] },
      { fromId: "stanislawow", unitIds: ["g-sta-cav"] },
      { fromId: "bucovina", unitIds: ["g-buc-inf"] },
    ])!
    expect(converging.ratio).toBeGreaterThan(single.ratio)
    expect(converging.origins).toBeGreaterThan(1)
  })
})

describe("supply freeze diagnosis and fall-back (ADR 024)", () => {
  function frozenLublin(): GameState {
    const state = createInitialState("normal")
    const lublin = province(state, "lublin")
    const krakow = province(state, "krakow")
    lublin.controller = "central"
    lublin.units = [...krakow.units]
    krakow.units = []
    // Kielce is friendly but poorly supplied (no refit there masks attrition).
    const kielce = province(state, "kielce")
    kielce.controller = "central"
    kielce.units = []
    kielce.supplyModifier = -50
    applySupply(state)
    return state
  }

  it("lets a frozen stack fall back to a better-supplied province at attrition cost", async () => {
    const state = frozenLublin()
    const lublin = province(state, "lublin")
    const kielce = province(state, "kielce")
    expect(lublin.supply).toBeLessThan(30)
    expect(lublin.networkSupply).toBeGreaterThanOrEqual(30)
    expect(kielce.supply).toBeGreaterThan(lublin.supply)
    expect(kielce.supply).toBeLessThan(50)

    const played = await playTurn(state, [{ type: "move", unitId: "g-kra-11", to: "kielce" }])
    const move = played.record.resolutions.find(
      (item) => item.proposal.type === "move" && item.proposal.unit === "g-kra-11",
    )
    expect(move?.status).toBe("applied")
    expect(move?.summary).toMatch(/Falling back/)
    expect(move?.summary).toMatch(/stragglers cost \d+ strength/)
    const fallen = province(played.state, "kielce").units.find((unit) => unit.id === "g-kra-11")
    expect(fallen).toBeDefined()
    // 64 strength pays 12% (8) and 4 morale; no refit at supply < 50 hides it.
    expect(fallen!.strength).toBe(56)
    expect(fallen!.morale).toBe(76)
  })

  it("keeps fall-back attrition through income and refit at a well-supplied destination (playTurn)", async () => {
    // Regression (Tester B): the 12% attrition used to be refunded the same
    // turn by automatic refit + morale recovery (64 -> 56 in the resolver,
    // back to 64/80 by turn end), so falling back was free while the
    // chronicle claimed a cost. Destination supply >= 50 is exactly where
    // refit applies.
    const state = createInitialState("normal")
    const lublin = province(state, "lublin")
    const krakow = province(state, "krakow")
    lublin.controller = "central"
    lublin.units = [...krakow.units]
    krakow.units = []
    const kielce = province(state, "kielce")
    kielce.controller = "central"
    kielce.units = []
    applySupply(state)
    expect(province(state, "lublin").supply).toBeLessThan(30)
    expect(province(state, "kielce").supply).toBeGreaterThanOrEqual(50)

    const played = await playTurn(state, [{ type: "move", unitId: "g-kra-11", to: "kielce" }])
    const move = played.record.resolutions.find(
      (item) => item.proposal.type === "move" && item.proposal.unit === "g-kra-11",
    )
    expect(move?.status).toBe("applied")
    expect(move?.summary).toMatch(/Falling back from supply \d+: stragglers cost 8 strength/)

    // Chronicle and ledger now agree: the 8-strength / 4-morale cost persists
    // through turn end despite this fortnight's income and refit phase.
    const fallen = province(played.state, "kielce").units.find((unit) => unit.id === "g-kra-11")
    expect(fallen?.strength).toBe(56)
    expect(fallen?.morale).toBe(76)
    expect(
      played.record.logistics.some((line) => /Central Powers formations? receive reinforcements/.test(line)),
    ).toBe(false)
  })

  it("still refuses attacks and sideways moves from a frozen province, with the cause named", async () => {
    const state = frozenLublin()
    const played = await playTurn(state, [
      { type: "attack", from: "lublin", target: "wolyn", unitIds: ["g-kra-11"] },
    ])
    const attack = played.record.resolutions.find(
      (item) => item.proposal.type === "attack" && item.proposal.from === "lublin",
    )
    expect(attack?.status).toBe("rejected")
    expect(attack?.summary).toMatch(/cannot march: supply is \d+ \(need 30\)/)
    expect(attack?.summary).toMatch(/overcrowded/)
  })

  it("distinguishes crowded from cut off", () => {
    const crowded = frozenLublin()
    const attack = resolveTurn(crowded, {
      narration: "",
      proposals: [{ type: "attack", from: "lublin", target: "wolyn", units: ["g-kra-11"] }],
      events: [],
      diplomacy: [],
    })
    expect(attack.record.resolutions[0]?.summary).toMatch(/overcrowded.*capacity \d+/)

    // A Central Powers island with no road to a friendly depot: every
    // neighbour is Russian, so the network line itself collapses.
    const played = resolveTurn(
      (() => {
        const state = createInitialState("normal")
        const lublin = province(state, "lublin")
        lublin.controller = "central"
        lublin.units = province(state, "krakow").units
        province(state, "krakow").units = []
        province(state, "krakow").controller = "russia"
        return state
      })(),
      {
        narration: "",
        proposals: [{ type: "attack", from: "lublin", target: "wolyn", units: ["g-kra-11"] }],
        events: [],
        diplomacy: [],
      },
    )
    const rejected = played.record.resolutions.find((item) => item.proposal.type === "attack")
    expect(rejected?.status).toBe("rejected")
    expect(rejected?.summary).toMatch(/cut off: network supply \d+ < 30/)
    expect(rejected?.summary).toMatch(/no working route to a friendly depot/)
  })
})

describe("Kraków home-city warnings (ADR 024)", () => {
  it("warns during the fortnight Kraków falls, not only at the end", async () => {
    const state = createInitialState("normal")
    state.turn = 2
    province(state, "krakow").units = []
    const played = resolveTurn(state, {
      narration: "",
      proposals: [{ type: "attack", from: "kielce", target: "krakow", units: ["g-kie-inf"] }],
      events: [],
      diplomacy: [],
    })
    expect(province(played.state, "krakow").controller).toBe("russia")
    expect(played.state.result).toBeNull()
    expect(
      played.record.logistics.some((line) => line.startsWith("HOME CITY LOST.") && line.includes("Kraków")),
    ).toBe(true)
    const warnings = homeCityWarnings(played.state)
    expect(warnings[0]?.level).toBe("lost")
    expect(warnings[0]?.message).toMatch(/Retake it before the campaign closes/)
  })

  it("flags a thinly held Kraków before it falls", () => {
    const state = createInitialState("normal")
    province(state, "krakow").units = []
    const warnings = homeCityWarnings(state)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.level).toBe("threatened")
    expect(warnings[0]?.message).toMatch(/home city.*defeat/)
  })

  it("names the home-city stakes when an order empties Kraków", () => {
    const state = createInitialState("normal")
    const ids = province(state, "krakow")
      .units.filter((unit) => unit.faction === "central")
      .map((unit) => unit.id)
    const queue = playerOrdersToQueued([
      { type: "attack", from: "krakow", target: "kielce", unitIds: ids },
    ])
    const notes = queuedOrderRiskNotes(state, queue[0]!)
    expect(notes.some((note) => /empties Kraków, your home city/.test(note))).toBe(true)
    expect(notes.some((note) => /campaign is a defeat/.test(note))).toBe(true)
  })
})
