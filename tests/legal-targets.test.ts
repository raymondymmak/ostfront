import { describe, expect, it } from "vitest"
import { freshGame } from "@/lib/storage"
import {
  isNeighborOrderTarget,
  legalTargets,
  mapProvinceHoverNote,
  neighborTargetIds,
  nonAdjacentArrowHint,
} from "@/lib/ui/legal-targets"

describe("legalTargets", () => {
  it("lists friendly neighbors as move and hostile as attack from Kraków", () => {
    const { state } = freshGame()
    const targets = legalTargets(state, "krakow", [])
    expect(targets.from).toBe("krakow")
    expect(targets.canOrder).toBe(true)
    expect(targets.move).toContain("katowice")
    expect(targets.attack).toContain("kielce")
    expect(targets.reach.move).toContain("katowice")
    expect(targets.reach.attack).toContain("kielce")
    expect(targets.blocked).toEqual([])
  })

  it("exposes neighbor drop ids matching legalTargets (rejects non-adjacent)", () => {
    const { state } = freshGame()
    const targets = legalTargets(state, "krakow", [])
    const neighbors = neighborTargetIds(targets)
    expect(neighbors).toContain("katowice")
    expect(neighbors).toContain("kielce")
    expect(isNeighborOrderTarget(targets, "katowice")).toBe(true)
    expect(isNeighborOrderTarget(targets, "kielce")).toBe(true)
    // Lemberg borders Kraków; Warsaw does not.
    expect(isNeighborOrderTarget(targets, "lwow")).toBe(true)
    expect(isNeighborOrderTarget(targets, "warszawa")).toBe(false)
    expect(neighbors).not.toContain("warszawa")
    expect(nonAdjacentArrowHint("Kraków", "Warsaw")).toMatch(/do not share a border/)
  })

  it("blocks attacks below supply 30 but opens fall-back moves to better-supplied provinces", () => {
    const game = freshGame()
    const province = game.state.provinces.find((item) => item.id === "krakow")!
    province.supply = 20
    const targets = legalTargets(game.state, "krakow", [])
    // ADR 023: frozen stacks are not stuck — a move to a friendly province with
    // higher supply is a legal fall-back (attrition applies at resolution).
    expect(targets.attack).toEqual([])
    expect(targets.move).toContain("katowice")
    expect(targets.move).toContain("stanislawow")
    expect(targets.canOrder).toBe(true)
    expect(targets.reach.move.length).toBeGreaterThan(0)
    const kielceBlock = targets.blocked.find((item) => item.id === "kielce")
    expect(kielceBlock?.reason).toBe("Supply 20 < 30 · crowded")
    // The refusal rides on the blocked attack target, not on the origin card.
    expect(mapProvinceHoverNote(targets, "kielce")).toBe("Supply 20 < 30 · crowded")
    expect(mapProvinceHoverNote(targets, "katowice")).toMatch(/Kraków supply is 20/)
  })

  it("shows an origin supply card only on that province", () => {
    const game = freshGame()
    for (const province of game.state.provinces) {
      if (province.controller !== "central") continue
      province.supply = 27
      const targets = legalTargets(game.state, province.id, [])
      const self = mapProvinceHoverNote(targets, province.id) ?? ""
      if (self.startsWith("Supply ")) {
        expect(self).toMatch(new RegExp(`^Supply ${province.supply} < 30 · (crowded|cut off)$`))
      }
      for (const neighborId of province.neighbors) {
        const note = mapProvinceHoverNote(targets, neighborId) ?? ""
        // A blocked attack neighbour may carry the supply refusal (ADR 023);
        // an open fall-back neighbour may carry order warnings about the
        // origin, but never the below-30 refusal itself.
        if (targets.move.includes(neighborId)) {
          expect(note).not.toMatch(/Supply \d+ < 30/)
        } else if (note.startsWith("Supply ")) {
          expect(note).not.toContain(province.name)
        }
      }
    }
    // The loop set every Central Powers province to 27; restore Stanislav's
    // opening supply so it is a genuine better-supplied fall-back neighbour.
    game.state.provinces.find((item) => item.id === "stanislawow")!.supply = 89
    const ruthenia = legalTargets(game.state, "podkarpatska_rus", [])
    // Stanislav stays open as a fall-back; the refusal belongs to the attack side.
    expect(ruthenia.move).toContain("stanislawow")
    expect(mapProvinceHoverNote(ruthenia, "stanislawow")).not.toMatch(/Supply \d+ < 30/)
  })

  it("shows reach from Russian-held provinces without order permission", () => {
    const game = freshGame()
    const targets = legalTargets(game.state, "lwow", [])
    expect(targets.canOrder).toBe(false)
    expect(targets.move).toEqual([])
    expect(targets.attack).toEqual([])
    // Reach hints only — do not list neighbors as blocked "Central Powers" refusals.
    expect(targets.blocked).toEqual([])
    expect(targets.reach.move.length + targets.reach.attack.length).toBeGreaterThan(0)
    const lwow = game.state.provinces.find((item) => item.id === "lwow")!
    for (const id of lwow.neighbors) {
      const neighbor = game.state.provinces.find((item) => item.id === id)!
      if (neighbor.controller === "russia") expect(targets.reach.move).toContain(id)
      else expect(targets.reach.attack).toContain(id)
    }
  })
})