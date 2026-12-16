import { describe, expect, it } from "vitest"
import { stavkaTurn } from "@/lib/ai/stavka"
import { blankCampaign } from "@/lib/data/campaign"
import { createInitialState } from "@/lib/data/scenario"
import type { GameState, Province, Unit } from "@/lib/types"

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
  it("marches the lone Kielce corps to threatened Lublin instead of sitting on it", () => {
    const state = board([
      province({
        id: "kielce",
        neighbors: ["krakow", "lublin"],
        units: [unit({ id: "kie", strength: 36 })],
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
        neighbors: ["kielce", "lublin"],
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

  it("attacks a token Kraków on every difficulty even while the breach is open", () => {
    for (const difficulty of ["easy", "normal", "hard"] as const) {
      const proposals = stavkaTurn(tokenBoard(difficulty, 15, 2)).proposals
      expect(proposals).toContainEqual({
        type: "attack",
        from: "kielce",
        target: "krakow",
        units: ["kie"],
      })
    }
  })

  it("scales the token bar by difficulty", () => {
    const attacks = (difficulty: GameState["difficulty"]) =>
      stavkaTurn(tokenBoard(difficulty, 30, 0)).proposals.some(
        (proposal) => proposal.type === "attack" && proposal.target === "krakow",
      )
    expect(attacks("hard")).toBe(true)
    expect(attacks("normal")).toBe(true)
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
