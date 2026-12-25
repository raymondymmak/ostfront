import { describe, expect, it } from "vitest"
import { stavkaTurn } from "@/lib/ai/stavka"
import { blankCampaign } from "@/lib/data/campaign"
import { scenarioSpec } from "@/lib/data/objectives"
import { createInitialState } from "@/lib/data/scenario"
import { spendable } from "@/lib/engine/economy"
import { engagementOdds } from "@/lib/engine/turn"
import { playTurn } from "@/lib/gm"
import type { Difficulty, GameState, PlayerOrder, Province, Unit } from "@/lib/types"

function unit(partial: Partial<Unit> & Pick<Unit, "id">): Unit {
  return {
    name: partial.id,
    faction: "russia",
    strength: 50,
    morale: 80,
    kind: "infantry",
    ...partial,
  }
}

function province(partial: Partial<Province> & Pick<Province, "id">): Province {
  return {
    name: partial.name ?? partial.id,
    terrain: "plains",
    neighbors: [],
    rail: [],
    owner: "russia",
    controller: "russia",
    supply: 100,
    unrest: 0,
    fort: 0,
    units: [],
    supplyModifier: 0,
    ...partial,
  }
}

function board(
  provinces: Province[],
  difficulty: GameState["difficulty"] = "normal",
  turn = 1,
  seed = 7,
): GameState {
  return {
    ...blankCampaign(difficulty),
    version: 1,
    turn,
    date: "18 June 1915",
    seed,
    provinces,
    treasury: {
      central: { mp: 0, ip: 0 },
      russia: { mp: 9, ip: 9 },
    },
  }
}

describe("Stavka seeded openings", () => {
  it("varies the turn-0 orders by campaign seed but replays one seed identically", () => {
    const openings = new Set<string>()
    for (let seed = 1; seed <= 16; seed += 1) {
      const state = createInitialState("normal")
      state.seed = seed
      openings.add(JSON.stringify(stavkaTurn(state).proposals))
    }
    expect(openings.size).toBeGreaterThanOrEqual(4)

    const first = createInitialState("normal")
    first.seed = 42
    const second = createInitialState("normal")
    second.seed = 42
    expect(stavkaTurn(second).proposals).toEqual(stavkaTurn(first).proposals)
  })
})

describe("Stavka shoulder corps", () => {
  it("marches the lone Kielce corps to threatened Lublin when Kielce itself is quiet", () => {
    // Kraków (90) threatens Lublin but does not border Kielce, so Kielce's
    // own threat is zero and the reserve march is allowed.
    const state = board([
      province({
        id: "kielce",
        neighbors: ["lublin", "warszawa"],
        units: [unit({ id: "kie", strength: 36 })],
      }),
      province({
        id: "warszawa",
        neighbors: ["kielce"],
        depot: "russia",
        units: [
          unit({ id: "w1", strength: 35 }),
          unit({ id: "w2", strength: 35 }),
        ],
      }),
      province({
        id: "lublin",
        neighbors: ["kielce", "krakow"],
        terrain: "urban",
        fort: 2,
        units: [unit({ id: "lub", strength: 58 })],
      }),
      province({
        id: "krakow",
        owner: "central",
        controller: "central",
        neighbors: ["lublin"],
        units: [unit({ id: "big", faction: "central", strength: 90 })],
      }),
    ])
    expect(stavkaTurn(state).proposals).toContainEqual({
      type: "move",
      unit: "kie",
      to: "lublin",
    })
  })
})

describe("Stavka punishes a token-held Kraków", () => {
  function tokenBoard(difficulty: GameState["difficulty"], tokenStrength: number, fort: number) {
    return board(
      [
        province({
          id: "kielce",
          neighbors: ["krakow"],
          units: [unit({ id: "kie", strength: 36, morale: 60 })],
        }),
        province({
          id: "krakow",
          owner: "central",
          controller: "central",
          terrain: "urban",
          fort,
          depot: "central",
          neighbors: ["kielce"],
          units: [unit({ id: "tok", faction: "central", strength: tokenStrength, morale: 70 })],
        }),
        // Central Powers already hold Russian soil (breach): the old bar
        // sealed this front entirely (Easy could never attack home soil).
        province({
          id: "wolyn",
          owner: "russia",
          controller: "central",
          neighbors: [],
          units: [unit({ id: "cp", faction: "central", strength: 40 })],
        }),
      ],
      difficulty,
    )
  }

  it("attacks a routed Kraków on Normal/Hard even while the breach is open, and forgives it on Easy", () => {
    // Alone ratio here is ~2.7 (Kielce 36 morale 60 vs 6 morale 70, urban
    // fort 2, defence floored at 8) — past Normal's 2.25 punish bar and
    // Hard's 1.60, short of Easy's 3.0.
    for (const difficulty of ["normal", "hard"] as const) {
      const proposals = stavkaTurn(tokenBoard(difficulty, 6, 2)).proposals
      expect(proposals).toContainEqual({
        type: "attack",
        from: "kielce",
        target: "krakow",
        units: ["kie"],
      })
    }
    expect(stavkaTurn(tokenBoard("easy", 6, 2)).proposals).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ type: "attack", target: "krakow" })]),
    )
  })

  it("scales the punish bar by difficulty", () => {
    // Alone ratio ~2.18: past Hard's 1.60, short of Normal's 2.25 and
    // Easy's 3.0, and short of the breach bars (2.15/2.35/∞) too.
    const attacks = (difficulty: GameState["difficulty"]) =>
      stavkaTurn(tokenBoard(difficulty, 12, 0)).proposals.some(
        (proposal) => proposal.type === "attack" && proposal.target === "krakow",
      )
    expect(attacks("hard")).toBe(true)
    expect(attacks("normal")).toBe(false)
    expect(attacks("easy")).toBe(false)
  })

  it("judges the weakest Kraków formation (34 artillery) by ratio, not headcount", () => {
    // A fixed ≤32 trigger can never fire here; the odds can. A full-strength
    // Lemberg neighbour alone achieves roughly 2:1 against 34 guns in fort 2:
    // past Hard's punish bar, short of Normal's.
    const board34 = (difficulty: GameState["difficulty"]) =>
      board(
        [
          province({
            id: "lwow",
            neighbors: ["krakow"],
            units: [
              unit({ id: "big", strength: 90 }),
              unit({ id: "second", strength: 80 }),
            ],
          }),
          province({
            id: "krakow",
            owner: "central",
            controller: "central",
            terrain: "urban",
            fort: 2,
            depot: "central",
            neighbors: ["lwow"],
            units: [unit({ id: "guns", faction: "central", kind: "artillery", strength: 34, morale: 82 })],
          }),
          // Breach open, so only the punish trigger (not the ordinary
          // home-soil bar) can let Normal/Hard in.
          province({
            id: "wolyn",
            owner: "russia",
            controller: "central",
            neighbors: [],
            units: [unit({ id: "cp", faction: "central", strength: 40 })],
          }),
        ],
        difficulty,
      )
    const attacks = (difficulty: GameState["difficulty"]) =>
      stavkaTurn(board34(difficulty)).proposals.some(
        (proposal) => proposal.type === "attack" && proposal.target === "krakow",
      )
    expect(attacks("hard")).toBe(true)
    expect(attacks("normal")).toBe(false)
    expect(attacks("easy")).toBe(false)
  })

  it("takes an empty Kraków", () => {
    const state = board(
      [
        province({
          id: "kielce",
          neighbors: ["krakow"],
          units: [unit({ id: "kie", strength: 36 })],
        }),
        province({
          id: "krakow",
          owner: "central",
          controller: "central",
          terrain: "urban",
          fort: 2,
          depot: "central",
          neighbors: ["kielce"],
          units: [],
        }),
      ],
      "easy",
    )
    expect(stavkaTurn(state).proposals).toContainEqual({
      type: "attack",
      from: "kielce",
      target: "krakow",
      units: ["kie"],
    })
  })
})

describe("Stavka counterattacks lost objectives", () => {
  function retakeBoard(difficulty: GameState["difficulty"]) {
    return board(
      [
        province({
          id: "proskuriv",
          // Urban feeding capacity (62) covers the 55-strength corps, so this
          // board still measures Hard's retake bar rather than ADR 024's
          // single-origin concentration discount.
          terrain: "urban",
          neighbors: ["lwow"],
          units: [
            unit({ id: "weak", strength: 10, morale: 70 }),
            unit({ id: "strong", strength: 55, morale: 70 }),
          ],
        }),
        province({
          id: "lwow",
          owner: "central",
          controller: "central",
          neighbors: ["proskuriv"],
          units: [unit({ id: "hold", faction: "central", strength: 60, morale: 70 })],
        }),
      ],
      difficulty,
    )
  }

  it("retakes Lemberg on Hard at odds the old bar refused, and stays quiet on Easy/Normal", () => {
    expect(stavkaTurn(retakeBoard("hard")).proposals).toContainEqual({
      type: "attack",
      from: "proskuriv",
      target: "lwow",
      units: ["strong"],
    })
    expect(
      stavkaTurn(retakeBoard("easy")).proposals.some((proposal) => proposal.type === "attack"),
    ).toBe(false)
    expect(
      stavkaTurn(retakeBoard("normal")).proposals.some((proposal) => proposal.type === "attack"),
    ).toBe(false)
  })

  it("stages reserves beside a lost objective it cannot yet retake", () => {
    const state = board([
      province({
        id: "kielce",
        neighbors: ["warszawa"],
        units: [unit({ id: "kie", strength: 36 })],
      }),
      province({
        id: "warszawa",
        neighbors: ["kielce", "lublin"],
        depot: "russia",
        units: [
          unit({ id: "w1", strength: 35 }),
          unit({ id: "w2", strength: 35 }),
        ],
      }),
      province({
        id: "lublin",
        owner: "russia",
        controller: "central",
        neighbors: ["warszawa"],
        units: [unit({ id: "cp", faction: "central", strength: 120 })],
      }),
    ])
    expect(stavkaTurn(state).proposals).toContainEqual({
      type: "move",
      unit: "kie",
      to: "warszawa",
    })
  })
})

describe("Stavka fortification discipline", () => {
  it("digs the province it can hold, not the one about to fall", () => {
    const state = board([
      province({
        id: "lublin",
        neighbors: ["krakow"],
        units: [unit({ id: "lub", strength: 30 })],
      }),
      province({
        id: "krakow",
        owner: "central",
        controller: "central",
        neighbors: ["lublin"],
        units: [unit({ id: "big", faction: "central", strength: 120 })],
      }),
      province({
        id: "warszawa",
        neighbors: ["weak"],
        depot: "russia",
        units: [unit({ id: "w1", strength: 40 })],
      }),
      province({
        id: "weak",
        owner: "central",
        controller: "central",
        neighbors: ["warszawa"],
        units: [unit({ id: "w", faction: "central", strength: 40 })],
      }),
    ])
    const proposals = stavkaTurn(state).proposals
    expect(proposals).toContainEqual({ type: "fortify", province: "warszawa" })
    expect(proposals).not.toContainEqual({ type: "fortify", province: "lublin" })
  })

  it("never fortifies a province whose garrison already attacks this turn", () => {
    // Fortifying binds the whole garrison: digging here would cancel the
    // Warsaw prong into the weak neighbour the engine-side bug allowed.
    const state = board([
      province({
        id: "warszawa",
        neighbors: ["strong", "weak"],
        depot: "russia",
        units: [
          unit({ id: "w1", strength: 80 }),
          unit({ id: "w2", strength: 30 }),
        ],
      }),
      province({
        id: "strong",
        owner: "central",
        controller: "central",
        neighbors: ["warszawa"],
        units: [unit({ id: "s", faction: "central", strength: 120 })],
      }),
      province({
        id: "weak",
        owner: "central",
        controller: "central",
        neighbors: ["warszawa"],
        units: [unit({ id: "w", faction: "central", strength: 15 })],
      }),
    ])
    const proposals = stavkaTurn(state).proposals
    expect(proposals).toContainEqual({
      type: "attack",
      from: "warszawa",
      target: "weak",
      units: ["w1"],
    })
    expect(proposals).not.toContainEqual({ type: "fortify", province: "warszawa" })
  })

  it("does not dig at all when every candidate is about to fall", () => {
    const state = board([
      province({
        id: "lublin",
        neighbors: ["krakow"],
        units: [unit({ id: "lub", strength: 30 })],
      }),
      province({
        id: "krakow",
        owner: "central",
        controller: "central",
        neighbors: ["lublin"],
        units: [unit({ id: "big", faction: "central", strength: 120 })],
      }),
    ])
    expect(stavkaTurn(state).proposals).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ type: "fortify" })]),
    )
  })
})

describe("Stavka lone Kielce under threat", () => {
  function threatenedKielce(difficulty: Difficulty) {
    // Turn 2 so Easy reserve moves are also in scope. Lublin gives the
    // reserve planner a goal Kielce could march to — the guard must stop it.
    return board(
      [
        province({
          id: "kielce",
          neighbors: ["katowice", "krakow", "lublin"],
          units: [unit({ id: "kie", strength: 36 })],
        }),
        province({
          id: "katowice",
          owner: "central",
          controller: "central",
          neighbors: ["kielce"],
          units: [unit({ id: "threat", faction: "central", strength: 90 })],
        }),
        province({
          id: "krakow",
          owner: "central",
          controller: "central",
          terrain: "urban",
          fort: 2,
          depot: "central",
          neighbors: ["kielce"],
          units: [],
        }),
        province({
          id: "lublin",
          neighbors: ["kielce"],
          terrain: "urban",
          fort: 2,
          units: [unit({ id: "lub", strength: 58 })],
        }),
      ],
      difficulty,
      2,
    )
  }

  it("does not abandon threatened Kielce — by attack or reserve march — on any difficulty", () => {
    // Easy/Normal: the lone-corps guard (threat ≥ 0.9) blocks both the
    // Kraków attack and the reserve march to Lublin. Hard: the
    // threatened-front rule blocks both — Kielce may only strike Katowice.
    for (const difficulty of ["easy", "normal", "hard"] as const) {
      const proposals = stavkaTurn(threatenedKielce(difficulty)).proposals
      expect(
        proposals.some(
          (proposal) =>
            proposal.type === "attack" && proposal.from === "kielce" && proposal.target === "krakow",
        ),
      ).toBe(false)
      expect(
        proposals.some((proposal) => proposal.type === "move" && proposal.unit === "kie"),
      ).toBe(false)
    }
  })
})

describe("difficulty scaling in full campaigns", () => {
  const RANK: Record<string, number> = {
    defeat: 0,
    draw: 1,
    marginal: 2,
    victory: 3,
    decisive: 4,
    brilliant: 5,
  }

  function distanceToTargets(state: GameState, from: string, targets: Set<string>): number {
    if (targets.has(from)) return 0
    const seen = new Set([from])
    let edge = [from]
    let steps = 0
    while (edge.length) {
      steps += 1
      const next: string[] = []
      for (const id of edge) {
        const found = state.provinces.find((item) => item.id === id)!
        for (const neighbor of found.neighbors) {
          if (seen.has(neighbor)) continue
          if (targets.has(neighbor)) return steps
          seen.add(neighbor)
          next.push(neighbor)
        }
      }
      edge = next
    }
    return 99
  }

  /** Competent player: keep the depot's strongest corps home, attack toward the eastern objectives, recruit. */
  async function competentCampaign(difficulty: Difficulty, seed: number) {
    let state = createInitialState(difficulty)
    state.seed = seed
    const eastern = scenarioSpec(state.scenario)
      .objectives.filter((objective) => objective.side === "eastern")
      .map((objective) => objective.id)
    const southern = [
      "krakow",
      "lwow",
      "kielce",
      "katowice",
      "stanislawow",
      "podkarpatska_rus",
      "eastern_slovakia",
      "tesinsko",
      "bucovina",
      "lublin",
      "wolyn",
    ]
    for (let turn = 0; turn < 8 && !state.result; turn += 1) {
      const orders: PlayerOrder[] = []
      const used = new Set<string>()
      const targets = new Set(
        eastern.filter(
          (id) => state.provinces.find((item) => item.id === id)?.controller !== "central",
        ),
      )
      const provinces = state.provinces
        .filter((item) => item.controller === "central" && southern.includes(item.id))
        .sort(
          (a, b) =>
            distanceToTargets(state, a.id, targets) - distanceToTargets(state, b.id, targets),
        )
      let attacks = 0
      for (const found of provinces) {
        if (found.supply < 30) continue
        const units = found.units.filter(
          (item) => item.faction === "central" && !used.has(item.id),
        )
        const spare =
          found.depot === "central" && units.length > 1
            ? [...units].sort((a, b) => b.strength - a.strength).slice(1)
            : units
        if (!spare.length) continue
        let best: { to: string; score: number } | null = null
        for (const neighborId of found.neighbors) {
          const target = state.provinces.find((item) => item.id === neighborId)!
          if (target.controller === "central") continue
          const odds = engagementOdds(
            state,
            found.id,
            target.id,
            spare.map((item) => item.id),
          )
          if (!odds) continue
          const objective = targets.has(target.id)
          if (!odds.empty && odds.ratio < (objective ? 0.85 : 1.0)) continue
          if (!objective && distanceToTargets(state, target.id, targets) >= distanceToTargets(state, found.id, targets)) continue
          const score = (objective ? 100 : 0) + Math.min(odds.ratio, 3)
          if (!best || score > best.score) best = { to: target.id, score }
        }
        if (best && attacks < 3) {
          orders.push({
            type: "attack",
            from: found.id,
            target: best.to,
            unitIds: spare.map((item) => item.id),
          })
          spare.forEach((item) => used.add(item.id))
          attacks += 1
          continue
        }
        if (!targets.size) continue
        const step = found.neighbors
          .filter(
            (neighborId) =>
              state.provinces.find((item) => item.id === neighborId)?.controller === "central",
          )
          .sort(
            (a, b) => distanceToTargets(state, a, targets) - distanceToTargets(state, b, targets),
          )[0]
        if (step && distanceToTargets(state, step, targets) < distanceToTargets(state, found.id, targets)) {
          const mover = [...spare].sort((a, b) => b.strength - a.strength)[0]
          orders.push({ type: "move", unitId: mover.id, to: step })
          used.add(mover.id)
        }
      }
      const budget = spendable(state, "central", used)
      if (budget.mp >= 6 && budget.ip >= 3) {
        const yard = state.provinces.find(
          (item) => item.id === "krakow" && item.controller === "central" && item.supply >= 60,
        )
        if (yard) orders.push({ type: "recruit", provinceId: yard.id, unitKind: "infantry" })
      }
      state = (await playTurn(state, orders)).state
    }
    return { grade: state.result?.grade ?? "draw", homeLost: state.homeLost }
  }

  it("is winnable on Easy and Normal across seeds, and clearly harder on Hard", async () => {
    const seeds = [1000, 1017, 1034, 1051]
    const results = {} as Record<Difficulty, { grade: string; homeLost: boolean }[]>
    for (const difficulty of ["easy", "normal", "hard"] as const) {
      results[difficulty] = []
      for (const seed of seeds) {
        results[difficulty].push(await competentCampaign(difficulty, seed))
      }
    }
    for (const difficulty of ["easy", "normal"] as const) {
      for (const result of results[difficulty]) {
        expect(RANK[result.grade]).toBeGreaterThanOrEqual(RANK.marginal)
        expect(result.homeLost).toBe(false)
      }
    }
    const average = (difficulty: Difficulty) =>
      results[difficulty].reduce((sum, item) => sum + RANK[item.grade], 0) / seeds.length
    expect(average("hard")).toBeLessThan(average("normal"))
  })
})
