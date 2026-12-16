// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { describe, expect, it, vi } from "vitest"
import { clearAdvisorChatHistory } from "@/components/advisor-panel"
import { DocumentTray } from "@/components/document-tray"
import { OrderPanel } from "@/components/order-panel"
import { ProvincePanel } from "@/components/province-panel"
import { createInitialState } from "@/lib/data/scenario"
import { scenarioSpec } from "@/lib/data/objectives"
import { availableVictoryPoints } from "@/lib/engine/victory"
import { provinceActionState } from "@/lib/orders"
import { isBattleRoutineLine, routineLog, routineLogByTurn } from "@/lib/news/select"
import { armedClickOrigin, clickProvince } from "@/lib/ui/click-order"
import { fortDisplay } from "@/lib/ui/fort-display"
import { frontEmphasis } from "@/lib/ui/front-emphasis"
import { objectiveDisplay, scoreObjectiveValue } from "@/lib/ui/objective-display"
import { createDefaultTableWindows, focusWindow, TABLE_WINDOW_SIZE_HINTS } from "@/lib/ui/table-windows"
import { createDefaultTeachWindows, focusTeachWindow } from "@/lib/ui/teach-windows"
import { authoritativeLessonState } from "@/lib/teach/lessons"
import { TeachSessionQuerySchema } from "@/lib/schema"
import type { TurnRecord } from "@/lib/types"

const noop = () => {}

function render(node: React.ReactNode) {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  return {
    host,
    async mount() {
      await act(async () => {
        root.render(node)
      })
    },
    async unmount() {
      await act(async () => root.unmount())
      host.remove()
    },
  }
}

function baseRecord(overrides: Partial<TurnRecord> = {}): TurnRecord {
  return {
    turn: 0,
    date: "2 May 1915",
    narration: "",
    diplomacy: [],
    resolutions: [],
    events: [],
    controlChanges: [],
    logistics: [],
    notes: [],
    gmSource: "mock",
    ...overrides,
  }
}

function battleResolution(targetId: string, summary = "Assault goes in.") {
  return {
    proposal: { type: "attack" as const, from: "krakow", target: targetId, units: ["u1"] },
    status: "applied" as const,
    summary,
    battle: {
      targetId,
      attacker: "central" as const,
      defender: "russia" as const,
      kind: "assault" as const,
      prongs: 1,
      origins: ["krakow"],
      attackerLoss: 5,
      defenderLoss: 9,
      encircled: false,
      attackerWon: true,
      attack: 10,
      defense: 5,
      ratio: 2,
      roll: 3,
      launchSupply: {},
      pooledSupply: null,
    },
  }
}

describe("Play Again clears save and Chief chat", () => {
  it("clearAdvisorChatHistory drops the persisted chat", () => {
    window.sessionStorage.setItem("ostfront-advisor-v1", JSON.stringify([{ role: "user", content: "hi" }]))
    clearAdvisorChatHistory()
    expect(window.sessionStorage.getItem("ostfront-advisor-v1")).toBeNull()
  })

  it("game shell wires Play Again to the clearing teardown", () => {
    const src = readFileSync("components/game-app.tsx", "utf8")
    expect(src).toContain("onPlayAgain={playAgain}")
    const playAgain = src.slice(src.indexOf("function playAgain()"), src.indexOf("function reset()"))
    expect(playAgain).toContain("clearCampaignLocalState()")
    const teardown = src.slice(
      src.indexOf("function clearCampaignLocalState()"),
      src.indexOf("function playAgain()"),
    )
    expect(teardown).toContain("clearGame()")
    expect(teardown).toContain("clearAdvisorChatHistory()")
    expect(teardown).toContain("setGame(freshGame())")
    expect(playAgain).toContain("setChatEpoch")
  })
})

describe("floating papers do not bury the Orders controls", () => {
  function overlaps(a: { x: number; y: number; w: number; h: number }, b: typeof a) {
    return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  }
  function rect(windows: ReturnType<typeof createDefaultTableWindows>, id: string) {
    const item = windows.find((w) => w.id === id)!
    const hint = TABLE_WINDOW_SIZE_HINTS[id as keyof typeof TABLE_WINDOW_SIZE_HINTS]
    return { x: item.x, y: item.y, w: item.width ?? hint.w, h: item.height ?? hint.h }
  }

  it("opening Province or Chief of Staff nudges off the Orders rect", () => {
    let windows = createDefaultTableWindows(1440, 820)
    expect(windows.find((w) => w.id === "orders")?.open).toBe(true)
    windows = focusWindow(windows, "province")
    expect(overlaps(rect(windows, "province"), rect(windows, "orders"))).toBe(false)
    windows = focusWindow(windows, "advisor")
    expect(overlaps(rect(windows, "advisor"), rect(windows, "orders"))).toBe(false)
  })

  it("click-focusing an already open paper does not move it", () => {
    let windows = createDefaultTableWindows(1440, 820)
    const before = windows.find((w) => w.id === "legend")!
    windows = focusWindow(windows, "legend")
    const after = windows.find((w) => w.id === "legend")!
    expect({ x: after.x, y: after.y }).toEqual({ x: before.x, y: before.y })
  })

  it("/teach opening Province also nudges off Orders", () => {
    let windows = createDefaultTeachWindows(1440, 820)
    windows = focusTeachWindow(windows, "province")
    const orders = windows.find((w) => w.id === "orders")!
    const province = windows.find((w) => w.id === "province")!
    expect(province.x + 360).toBeLessThanOrEqual(orders.x)
  })

  it("Close-the-fortnight lives in a footer outside the scroll area", async () => {
    const state = createInitialState("normal")
    const view = render(
      <OrderPanel
        state={state}
        queue={[]}
        onQueue={noop}
        orderMode={false}
        onOrderMode={noop}
        hint={null}
        busy={false}
        onEndTurn={noop}
        onSelect={noop}
      />,
    )
    await view.mount()
    const endTurn = view.host.querySelector("[data-testid=end-turn]")
    expect(endTurn?.textContent).toContain("Close the fortnight")
    expect(view.host.querySelector("[data-testid=orders-footer]")?.contains(endTurn)).toBe(true)
    await view.unmount()
  })
})

describe("desktop tray click opens the paper", () => {
  it("clicking a stowed desktop tab restores it (hover still works)", async () => {
    const onRestore = vi.fn()
    const items = [
      { id: "orders" as const, label: "Orders", testId: "orders-toggle" },
      { id: "log" as const, label: "Log", testId: "log-toggle" },
    ]
    const view = render(
      <DocumentTray items={items} openById={{ orders: true, log: false }} onRestore={onRestore} />,
    )
    await view.mount()
    const tab = view.host.querySelector<HTMLElement>("[data-testid=log-toggle]")!
    await act(async () => {
      tab.click()
    })
    expect(onRestore).toHaveBeenCalledWith("log")
    await view.unmount()
  })
})

describe("click-to-order", () => {
  it("first click arms, second clicks queues, re-click disarms", () => {
    expect(clickProvince({ pendingId: null }, "krakow")).toEqual({ action: "select", pendingId: "krakow" })
    expect(clickProvince({ pendingId: "krakow" }, "kielce")).toEqual({
      action: "order",
      pendingId: null,
      from: "krakow",
      to: "kielce",
    })
    expect(clickProvince({ pendingId: "krakow" }, "krakow")).toEqual({ action: "clear", pendingId: null })
  })

  it("an origin with a queued order disarms so the next click selects instead", () => {
    const queued = [{ from: "krakow" }]
    expect(armedClickOrigin("krakow", queued)).toBeNull()
    expect(armedClickOrigin("kielce", queued)).toBe("kielce")
    expect(armedClickOrigin(null, queued)).toBeNull()
    expect(clickProvince({ pendingId: armedClickOrigin("krakow", queued) }, "kielce")).toEqual({
      action: "select",
      pendingId: "kielce",
    })
    // Stale arm from before a reload (selection cleared/changed) is not armed.
    expect(armedClickOrigin("kielce", [], null)).toBeNull()
    expect(armedClickOrigin("kielce", [], "krakow")).toBeNull()
    expect(armedClickOrigin("kielce", [], "kielce")).toBe("kielce")
  })

  it("both maps use the shared click flow and keep the drag queue path", () => {
    const war = readFileSync("components/war-map.tsx", "utf8")
    const svg = readFileSync("components/svg-map.tsx", "utf8")
    expect(war).toContain("clickProvince")
    expect(war).toContain("onDraw(origin, target, commitAll)")
    expect(svg).toContain("clickProvince")
    expect(svg).toContain("onDraw(from, target)")
  })
})

describe("VP badge agrees with the scoreboard", () => {
  it("eastern objectives count toward the 9 VP score; Kraków does not", () => {
    const state = createInitialState("normal")
    expect(availableVictoryPoints(state)).toBe(9)
    expect(objectiveDisplay("gorlice", "lwow")).toMatchObject({ vp: 4, countsTowardScore: true, label: "★ 4 VP" })
    expect(objectiveDisplay("gorlice", "krakow")).toMatchObject({ vp: 2, countsTowardScore: false })
    expect(objectiveDisplay("gorlice", "krakow")?.label).toContain("not in the 9 VP score")
    const spec = scenarioSpec("gorlice")
    const sum = spec.objectives.reduce((s, o) => s + scoreObjectiveValue("gorlice", o.id), 0)
    expect(sum).toBe(availableVictoryPoints(state))
  })

  it("province panel shows the home-city wording for Kraków", async () => {
    const state = createInitialState("normal")
    const krakow = state.provinces.find((p) => p.id === "krakow")!
    const view = render(
      <ProvincePanel
        state={state}
        province={krakow}
        budget={{ mp: 20, ip: 20 }}
        onSelect={noop}
        onOrder={noop}
        onFortify={noop}
        onRecruit={noop}
        onCancelRecruit={noop}
      />,
    )
    await view.mount()
    const badge = view.host.querySelector("[data-testid=objective-badge]")
    expect(badge?.textContent).toContain("Home city")
    expect(badge?.getAttribute("data-counts-toward-score")).toBe("false")
    await view.unmount()
  })
})

describe("fortification display is consistent", () => {
  it("pending level reads as effective level, never two levels at once", () => {
    expect(fortDisplay({ fort: 2, fortPending: 1 }).text).toBe(
      "Fortification 3 / 3 · level 2 now, level 3 next fortnight",
    )
    expect(fortDisplay({ fort: 2, fortPending: 0 }).text).toBe("Fortification 2 / 3")
    expect(fortDisplay({ fort: 3 }).text).toBe("Fortification 3 / 3 · fortified to level 3")
    const state = createInitialState("normal")
    const krakow = state.provinces.find((p) => p.id === "krakow")!
    krakow.fort = 2
    krakow.fortPending = 1
    const action = provinceActionState(state, "krakow", [], { mp: 99, ip: 99 })
    expect(action.fortify.reason).toContain("3 / 3")
    expect(action.fortify.reason).not.toBe("Fortified to level 3")
  })

  it("panel shows the single fortification line", async () => {
    const state = createInitialState("normal")
    const krakow = state.provinces.find((p) => p.id === "krakow")!
    krakow.fort = 2
    krakow.fortPending = 1
    const view = render(
      <ProvincePanel
        state={state}
        province={krakow}
        budget={{ mp: 20, ip: 20 }}
        onSelect={noop}
        onOrder={noop}
        onFortify={noop}
        onRecruit={noop}
        onCancelRecruit={noop}
      />,
    )
    await view.mount()
    expect(view.host.querySelector("[data-testid=province-fortification]")?.textContent).toContain("3 / 3")
    await view.unmount()
  })
})

describe("chronicle collapses supply spam behind battles", () => {
  it("battles come first and repeated supply families collapse to a summary", () => {
    const logistics = [
      ...Array.from({ length: 6 }, (_, i) => `Army ${i}: 90 strength exceeds supply capacity 50`),
      "Kraków drops below supply 30. Its formations cannot advance next fortnight.",
      "Kielce drops below supply 30. Its formations cannot advance next fortnight.",
      "Lemberg drops below supply 30. Its formations cannot advance next fortnight.",
      "Central Powers collect 2 manpower and 1 industry.",
    ]
    const rows = routineLog(baseRecord({ logistics, resolutions: [battleResolution("lwow")] }))
    expect(rows[0]).toContain("Ours −5")
    expect(isBattleRoutineLine(rows[0]!)).toBe(true)
    expect(rows.filter((r) => /below supply/.test(r))).toHaveLength(2)
    expect(rows.some((r) => /more supply notices/.test(r))).toBe(true)
    expect(rows.length).toBeLessThanOrEqual(8)
  })

  it("a supply notice repeated next fortnight is not repeated in the drawer", () => {
    const line = "Kraków drops below supply 30. Its formations cannot advance next fortnight."
    const groups = routineLogByTurn([
      baseRecord({ turn: 0, date: "2 May", logistics: [line], resolutions: [battleResolution("kielce")] }),
      baseRecord({ turn: 1, date: "16 May", logistics: [line], resolutions: [battleResolution("lwow")] }),
    ])
    const joined = groups.map((g) => g.lines.join(" ")).join("\n")
    expect(joined.match(/below supply 30/g)).toHaveLength(1)
    expect(groups.every((g) => g.lines.some(isBattleRoutineLine))).toBe(true)
  })
})

describe("/teach difficulty selector is wired to the board", () => {
  it("session schema defaults to easy and accepts hard", () => {
    expect(TeachSessionQuerySchema.parse({ lessonId: "converging-lublin" }).difficulty).toBe("easy")
    expect(
      TeachSessionQuerySchema.parse({ lessonId: "converging-lublin", difficulty: "hard" }).difficulty,
    ).toBe("hard")
  })

  it("harder difficulty strengthens the Russian defenders", () => {
    const easy = authoritativeLessonState("converging-lublin", "guided", "easy")
    const normal = authoritativeLessonState("converging-lublin", "guided", "normal")
    const hard = authoritativeLessonState("converging-lublin", "guided", "hard")
    const strength = (s: typeof easy) =>
      s.provinces.find((p) => p.id === "lublin")!.units.find((u) => u.id === "teach-xxiv")!.strength
    expect(hard.difficulty).toBe("hard")
    expect(strength(easy)).toBeLessThan(strength(normal))
    expect(strength(normal)).toBeLessThan(strength(hard))
    expect(strength(easy)).toBe(82)

    const supplyEasy = authoritativeLessonState("supply-tradeoff", "guided", "easy")
    const supplyHard = authoritativeLessonState("supply-tradeoff", "guided", "hard")
    const defender = (s: typeof supplyEasy) =>
      s.provinces.find((p) => p.id === "kielce")!.units.find((u) => u.id === "teach-def")!.strength
    expect(defender(supplyHard)).toBeGreaterThan(defender(supplyEasy))
  })

  it("teaching app renders the selector and sends difficulty on session/resolve", () => {
    const src = readFileSync("components/teaching-app.tsx", "utf8")
    expect(src).toContain('data-testid="teach-difficulty"')
    expect(src).toContain("teach-difficulty-${id}")
    expect(src).toContain("difficulty=${nextDifficulty}")
    expect(src).toContain("difficulty,")
  })
})

describe("board front emphasis follows the campaign", () => {
  it("flags the contact line, the next objective, and outmatched provinces as threats", () => {
    const state = createInitialState("normal")
    const emphasis = frontEmphasis(state)
    expect(emphasis.objectiveId).toBe("lwow")
    expect(emphasis.frontIds.length).toBeGreaterThan(0)
    expect(new Set(emphasis.frontIds).size).toBe(emphasis.frontIds.length)

    const target = state.provinces.find(
      (p) =>
        p.controller === "central" &&
        p.units.some((u) => u.faction === "central") &&
        p.neighbors.some((id) => state.provinces.find((n) => n.id === id)?.controller === "russia"),
    )!
    expect(target).toBeTruthy()
    for (const id of target.neighbors) {
      const neighbor = state.provinces.find((n) => n.id === id)!
      if (neighbor.controller === "russia") {
        for (const unit of neighbor.units) unit.strength = 100
      }
    }
    expect(frontEmphasis(state).threatIds).toContain(target.id)
  })

  it("war map layers carry a front outline without touching fills", () => {
    const layers = readFileSync("lib/map/war-map-layers.ts", "utf8")
    expect(layers).toContain("front-outline")
    expect(layers).toContain("threatened")
  })
})
