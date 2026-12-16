import { beforeEach, describe, expect, it } from "vitest"
import { createInitialState } from "@/lib/data/scenario"
import { staffMap } from "@/lib/gm/advisor"
import {
  bestCandidateAttack,
  candidateAttackForQuestion,
  collectMentionedProvinceIds,
  factionStrength,
  marchingColumnIds,
  renderAdvisorGameFacts,
} from "@/lib/gm/advisor-game-facts"
import { provinceLabel } from "@/lib/news/battle"
import { coachCampaign } from "@/lib/gm/campaign-coach"
import { engagementOdds } from "@/lib/engine/turn"
import { formatUiOddsForAdvisor } from "@/lib/ui/odds-band"
import type { PlayerOrder, TurnRecord } from "@/lib/types"

const CANNED_LINE = "What axis are you weighing this fortnight?"

function centralUnitIds(state: ReturnType<typeof createInitialState>, provinceId: string): string[] {
  const map = staffMap(state)
  return (
    map.provinces
      .find((province) => province.id === provinceId)
      ?.units.filter((unit) => unit.faction === "central")
      .map((unit) => unit.id) ?? []
  )
}

function emptiedKrakowState() {
  const state = structuredClone(createInitialState("normal"))
  const krakow = state.provinces.find((province) => province.id === "krakow")!
  krakow.units = krakow.units.filter((unit) => unit.faction !== "central")
  return state
}

function starvedKatowiceState() {
  const state = structuredClone(createInitialState("normal"))
  state.provinces.find((province) => province.id === "katowice")!.supplyModifier = -55
  return state
}

const controlChangeRecord: TurnRecord = {
  turn: 0,
  date: "2 May 1915",
  narration: "",
  diplomacy: [],
  resolutions: [],
  events: [],
  controlChanges: [
    { provinceId: "lwow", name: "Lemberg", from: "russia", to: "central" },
  ],
  logistics: [],
  notes: [],
  gmSource: "mock",
}

describe("chief question grounding", () => {
  beforeEach(() => {
    delete process.env.LLM_API_KEY
    delete process.env.OPENAI_API_KEY
    delete process.env.OSTFRONT_ADVISOR_FIXTURE
  })

  it("answers the empty-home-city question from the board, not the canned line", async () => {
    const result = await coachCampaign({
      state: emptiedKrakowState(),
      log: [],
      messages: [{ role: "user", content: "Krakow is safe, right? I can leave it empty?" }],
      queuedOrders: [],
    })
    expect(result.reply).not.toContain(CANNED_LINE)
    expect(result.reply).not.toMatch(/strongest contact/i)
    expect(result.reply).toMatch(/Krak/)
    expect(result.reply).toMatch(/empty of Central formations/i)
    expect(result.reply).toMatch(/next door still fields \d+ strength/i)
    expect(result.stance).toBe("warn")
    expect(result.highlights[0]?.provinceId).toBe("krakow")
  })

  it("confirms safety with engine numbers when the home city is garrisoned", async () => {
    const state = createInitialState("normal")
    const map = staffMap(state)
    const strength = map.provinces
      .find((province) => province.id === "krakow")!
      .units.filter((unit) => unit.faction === "central")
      .reduce((sum, unit) => sum + unit.strength, 0)
    const result = await coachCampaign({
      state,
      log: [],
      messages: [{ role: "user", content: "Krakow is safe, right? I can leave it empty?" }],
      queuedOrders: [],
    })
    expect(result.reply).toMatch(/yes — Kraków holds \d+ Central strength/i)
    expect(result.reply).toContain(`${strength} Central strength`)
    expect(result.reply).not.toMatch(/empty of Central formations/i)
    expect(result.stance).toBe("confirm")
  })

  it("quotes the grounded figure for the specific queued attack asked about", async () => {
    const state = createInitialState("normal")
    const unitIds = centralUnitIds(state, "krakow")
    const preview = engagementOdds(staffMap(state), "krakow", "kielce", unitIds)!
    const expected = (Math.round(preview.ratio * 10) / 10).toFixed(1).replace(/\.0$/, "")
    const queued: PlayerOrder[] = [{ type: "attack", from: "krakow", target: "kielce", unitIds }]
    const result = await coachCampaign({
      state,
      log: [],
      messages: [
        { role: "user", content: "What odds do I have on my queued Kielce attack — will it work?" },
      ],
      queuedOrders: queued,
      selectedProvinceId: "krakow",
    })
    expect(result.reply).toMatch(/queued/i)
    expect(result.reply).toContain(`${expected}:1`)
    expect(result.reply).not.toContain(CANNED_LINE)
  })

  it("answers a supply-threat question with the supply floor and no invented odds", async () => {
    const state = starvedKatowiceState()
    const map = staffMap(state)
    const supply = map.provinces.find((province) => province.id === "katowice")!.supply
    expect(supply).toBeLessThan(60)
    const unitIds = centralUnitIds(state, "katowice")
    const result = await coachCampaign({
      state,
      log: [],
      messages: [{ role: "user", content: "Is my supply going to kill the Kielce attack?" }],
      queuedOrders: [{ type: "attack", from: "katowice", target: "kielce", unitIds }],
      selectedProvinceId: "katowice",
    })
    expect(result.reply).toContain(`Katowice supply is ${supply}`)
    expect(result.reply).toContain("30")
    expect(result.reply).not.toMatch(/:\s*1\b/)
    expect(result.reply).not.toContain(CANNED_LINE)
  })

  it("gives varied, topic-matched answers to varied questions and a valid stance every time", async () => {
    const queuedIds = centralUnitIds(createInitialState("normal"), "krakow")
    const cases = await Promise.all([
      coachCampaign({
        state: emptiedKrakowState(),
        log: [],
        messages: [{ role: "user", content: "Krakow is safe, right? I can leave it empty?" }],
        queuedOrders: [],
      }),
      coachCampaign({
        state: createInitialState("normal"),
        log: [],
        messages: [
          { role: "user", content: "What odds do I have on my queued Kielce attack — will it work?" },
        ],
        queuedOrders: [{ type: "attack", from: "krakow", target: "kielce", unitIds: queuedIds }],
      }),
      coachCampaign({
        state: starvedKatowiceState(),
        log: [],
        messages: [{ role: "user", content: "Is my supply going to kill the Kielce attack?" }],
        queuedOrders: [],
        selectedProvinceId: "katowice",
      }),
      coachCampaign({
        state: createInitialState("normal"),
        log: [controlChangeRecord],
        messages: [{ role: "user", content: "What changed since the last turn?" }],
        queuedOrders: [],
      }),
      coachCampaign({
        state: createInitialState("normal"),
        log: [],
        messages: [{ role: "user", content: "How are we doing on objectives and victory points?" }],
        queuedOrders: [],
      }),
    ])
    const replies = cases.map((result) => result.reply)
    expect(new Set(replies).size).toBe(replies.length)
    for (const result of cases) {
      expect(result.reply).not.toContain(CANNED_LINE)
      expect(result.reply).not.toMatch(/strongest contact/i)
      expect(result.stance).toMatch(/^(probe|warn|confirm|brief)$/)
      expect(result.stance).not.toBe("absent")
    }
    expect(cases[2]!.reply).toMatch(/supply/i)
    expect(cases[3]!.reply).toMatch(/Lemberg passed to the Central Powers/)
    expect(cases[3]!.reply).toMatch(/Since last turn/)
    expect(cases[4]!.reply).toMatch(/victory points/i)
  })

  it("judges Kraków safety by the enemy threat preview, not garrison alone", async () => {
    const state = structuredClone(createInitialState("normal"))
    const krakow = state.provinces.find((province) => province.id === "krakow")!
    const lone = krakow.units.find((unit) => unit.faction === "central")!
    krakow.units = [
      ...krakow.units.filter((unit) => unit.faction !== "central"),
      { ...lone, strength: 10 },
    ]
    const map = staffMap(state)
    const target = map.provinces.find((province) => province.id === "krakow")!
    expect(factionStrength(target, "central")).toBe(10)
    const foeStrength = Math.max(
      ...target.neighbors.map((id) => {
        const neighbor = map.provinces.find((province) => province.id === id)!
        return neighbor.controller === "russia" ? factionStrength(neighbor, "russia") : 0
      }),
    )
    expect(foeStrength).toBeGreaterThan(100)

    const result = await coachCampaign({
      state,
      log: [],
      messages: [{ role: "user", content: "Krakow is safe, right? I can leave it empty?" }],
      queuedOrders: [],
    })
    expect(result.reply).toMatch(/Not on these figures/)
    expect(result.reply).toContain(`${foeStrength}`)
    expect(result.reply).toMatch(/preview reads .* for Russia/i)
    expect(result.reply).not.toMatch(/yes — Kraków holds/i)
    expect(result.stance).toBe("warn")
    expect(result.highlights[0]?.provinceId).toBe("krakow")
  })

  it("quotes one engine figure for the obvious candidate attack when nothing is queued", async () => {
    const state = createInitialState("normal")
    const map = staffMap(state)
    const candidate = bestCandidateAttack(map, { targetId: "kielce" })!
    const expected = (Math.round(candidate.preview.ratio * 10) / 10).toFixed(1).replace(/\.0$/, "")

    const result = await coachCampaign({
      state,
      log: [],
      messages: [{ role: "user", content: "What are the odds if I attack Kielce from Kraków?" }],
      queuedOrders: [],
    })
    expect(result.reply).toContain(expected + ":1")
    expect(result.reply.match(/:\s*1\b/g)).toHaveLength(1)
    expect(result.reply).toMatch(/Nothing is queued/)
    expect(result.stance).toMatch(/^(probe|warn|confirm|brief)$/)

    const generic = await coachCampaign({
      state,
      log: [],
      messages: [{ role: "user", content: "What are my odds this fortnight?" }],
      queuedOrders: [],
    })
    const best = bestCandidateAttack(map)!
    if (best.preview.empty) {
      expect(generic.reply).toMatch(/undefended/i)
    } else {
      const trimmed = (Math.round(best.preview.ratio * 10) / 10).toFixed(1).replace(/\.0$/, "")
      expect(generic.reply).toContain(trimmed + ":1")
    }
    expect(generic.reply.match(/:\s*1\b/g)?.length ?? 0).toBeLessThanOrEqual(1)
  })

  it("injects the candidate attack preview into GAME_FACTS for odds questions", () => {
    const map = staffMap(createInitialState("normal"))
    const candidate = bestCandidateAttack(map, { targetId: "kielce" })!
    const lines = renderAdvisorGameFacts(map, [], null, {
      latestUserMessage: "What are the odds if I attack Kielce from Kraków?",
      log: [],
    })
    const blob = lines.join("\n")
    expect(blob).toContain("Candidate attack preview")
    expect(blob).toContain(formatUiOddsForAdvisor(candidate.preview))
  })

  it("gives nonsense input a short grounded redirect, never the canned contact line", async () => {
    const result = await coachCampaign({
      state: createInitialState("normal"),
      log: [],
      messages: [{ role: "user", content: "flibberty gibbet zoom quux snizzle?" }],
      queuedOrders: [],
    })
    expect(result.reply).toMatch(/can't read that as a map question/i)
    expect(result.reply).not.toMatch(/Białystok|Bialystok/i)
    expect(result.reply).not.toMatch(/strongest contact/i)
    expect(result.reply).not.toContain(CANNED_LINE)
    expect(result.reply.length).toBeLessThan(300)
    expect(result.reply).toMatch(/next object is/i)
    expect(result.reply).toMatch(/Kraków holds \d+ Central strength/)
    expect(result.stance).toBe("brief")
  })

  it("redirects off-topic English questions instead of the canned contact lines", async () => {
    for (const content of ["What's the weather in Paris?", "tell me a joke about cats"]) {
      const result = await coachCampaign({
        state: createInitialState("normal"),
        log: [],
        messages: [{ role: "user", content }],
        queuedOrders: [],
      })
      expect(result.reply).toMatch(/can't read that as a map question/i)
      expect(result.reply).not.toMatch(/Białystok|Bialystok/i)
      expect(result.reply).not.toMatch(/Memel/i)
      expect(result.reply).not.toMatch(/strongest contact/i)
      expect(result.reply).not.toContain(CANNED_LINE)
      expect(result.reply.length).toBeLessThan(300)
      expect(result.stance).toBe("brief")
    }
  })

  it("still redirects off-topic English after a relevant earlier turn", async () => {
    const result = await coachCampaign({
      state: createInitialState("normal"),
      log: [],
      messages: [
        { role: "user", content: "What do you make of my queued plan?" },
        { role: "advisor", content: "What do you need Kielce for this fortnight?" },
        { role: "user", content: "What's the weather in Paris?" },
      ],
      queuedOrders: [],
    })
    expect(result.reply).toMatch(/can't read that as a map question/i)
    expect(result.reply).not.toMatch(/strongest contact/i)
  })

  it("does not redirect acknowledgments or short elliptical follow-ups", async () => {
    const queuedIds = centralUnitIds(createInitialState("normal"), "krakow")
    const queued: PlayerOrder[] = [
      { type: "attack", from: "krakow", target: "kielce", unitIds: queuedIds },
    ]
    const ack = await coachCampaign({
      state: createInitialState("normal"),
      log: [],
      messages: [
        { role: "user", content: "What do you make of my queued plan?" },
        { role: "advisor", content: "What do you need Kielce for this fortnight?" },
        { role: "user", content: "Sounds good, thanks" },
      ],
      queuedOrders: queued,
      selectedProvinceId: "krakow",
    })
    expect(ack.reply).not.toMatch(/can't read that as a map question/i)

    const elliptical = await coachCampaign({
      state: createInitialState("normal"),
      log: [],
      messages: [
        { role: "user", content: "What are the odds on my queued Kielce attack?" },
        { role: "advisor", content: "About 5.8:1 on the queued column. What then?" },
        { role: "user", content: "And then?" },
      ],
      queuedOrders: queued,
      selectedProvinceId: "krakow",
    })
    expect(elliptical.reply).not.toMatch(/can't read that as a map question/i)
  })

  it("honors the named origin when both origin and target are named", async () => {
    const state = createInitialState("normal")
    const map = staffMap(state)
    const katowice = map.provinces.find((province) => province.id === "katowice")!
    const expectedPreview = engagementOdds(
      map,
      "katowice",
      "kielce",
      marchingColumnIds(katowice, "central"),
    )!
    const expected = (Math.round(expectedPreview.ratio * 10) / 10).toFixed(1).replace(/\.0$/, "")
    const krakowPreview = engagementOdds(
      map,
      "krakow",
      "kielce",
      marchingColumnIds(map.provinces.find((p) => p.id === "krakow")!, "central"),
    )!
    const krakowFigure = (Math.round(krakowPreview.ratio * 10) / 10)
      .toFixed(1)
      .replace(/\.0$/, "")
    expect(expected).not.toBe(krakowFigure)

    const result = await coachCampaign({
      state,
      log: [],
      messages: [{ role: "user", content: "Kielce from Katowice — what are the odds?" }],
      queuedOrders: [],
    })
    expect(result.reply).toContain("Katowice")
    expect(result.reply).toContain(expected + ":1")
    expect(result.reply).not.toContain(krakowFigure + ":1")
  })

  it("honors a named origin alone, including elliptical follow-ups", async () => {
    const state = createInitialState("normal")
    const map = staffMap(state)
    const candidate = candidateAttackForQuestion(
      map,
      "What are the odds from Stanislawow?",
      collectMentionedProvinceIds(map, "What are the odds from Stanislawow?"),
    )
    expect(candidate?.kind).toBe("preview")
    if (candidate?.kind !== "preview") return
    expect(candidate.fromId).toBe("stanislawow")
    const expected = candidate.preview.empty
      ? null
      : (Math.round(candidate.preview.ratio * 10) / 10).toFixed(1).replace(/\.0$/, "")

    const result = await coachCampaign({
      state,
      log: [],
      messages: [{ role: "user", content: "What are the odds from Stanislawow?" }],
      queuedOrders: [],
    })
    expect(result.reply).toContain(provinceLabel("stanislawow"))
    if (expected) expect(result.reply).toContain(expected + ":1")
    expect(result.reply).not.toContain("Kraków into")

    const elliptical = await coachCampaign({
      state: createInitialState("normal"),
      log: [],
      messages: [
        { role: "user", content: "What are my odds this fortnight?" },
        { role: "advisor", content: "Nothing is queued there yet." },
        { role: "user", content: "from Stanislawow?" },
      ],
      queuedOrders: [],
    })
    expect(elliptical.reply).toContain(provinceLabel("stanislawow"))
    expect(elliptical.reply).not.toMatch(/can't read that as a map question/i)
  })

  it("honors a named single formation and refuses to substitute another origin's figure", async () => {
    const state = createInitialState("normal")
    const map = staffMap(state)
    const solo = engagementOdds(map, "krakow", "kielce", ["g-kra-11"])!
    const soloFigure = (Math.round(solo.ratio * 10) / 10).toFixed(1).replace(/\.0$/, "")

    const result = await coachCampaign({
      state,
      log: [],
      messages: [
        { role: "user", content: "What are the odds for the 11th Army into Kielce?" },
      ],
      queuedOrders: [],
    })
    expect(result.reply).toContain(soloFigure + ":1")
    expect(result.reply).toMatch(/11th Army/)

    const wrongOrigin = await coachCampaign({
      state: createInitialState("normal"),
      log: [],
      messages: [
        {
          role: "user",
          content: "What are the odds for the 11th Army from Katowice into Kielce?",
        },
      ],
      queuedOrders: [],
    })
    expect(wrongOrigin.reply).toMatch(/can't isolate/i)
    expect(wrongOrigin.reply).not.toMatch(/:\s*1\b/)
  })

  it("redirects safety/odds-shaped questions about places off the map", async () => {
    for (const content of [
      "Is Paris safe?",
      "Is it safe?",
      "What are the odds in Paris?",
    ]) {
      const result = await coachCampaign({
        state: createInitialState("normal"),
        log: [],
        messages: [{ role: "user", content }],
        queuedOrders: [],
      })
      expect(result.reply).toMatch(/can't read that as a map question/i)
      expect(result.reply).not.toMatch(/Białystok|Bialystok|Königsberg|Konigsberg|Memel/i)
      expect(result.reply).not.toMatch(/strongest contact/i)
      expect(result.reply).not.toMatch(/:\s*1\b/)
    }
  })

  it("resolves elliptical safety follow-ups to the last named province", async () => {
    const result = await coachCampaign({
      state: emptiedKrakowState(),
      log: [],
      messages: [
        { role: "user", content: "Is Kraków safe?" },
        { role: "advisor", content: "Kraków is empty of Central formations." },
        { role: "user", content: "Is it safe?" },
      ],
      queuedOrders: [],
    })
    expect(result.reply).toMatch(/Krak/)
    expect(result.reply).toMatch(/empty of Central formations/i)
    expect(result.reply).not.toMatch(/can't read that as a map question/i)
  })

  it("quotes no figure when the asked column cannot be isolated (Tester B probes)", async () => {
    const state = createInitialState("normal")
    const map = staffMap(state)
    const krakowLemberg = engagementOdds(
      map,
      "krakow",
      "lwow",
      marchingColumnIds(map.provinces.find((p) => p.id === "krakow")!, "central"),
    )!
    const substitutedFigure = (Math.round(krakowLemberg.ratio * 10) / 10)
      .toFixed(1)
      .replace(/\.0$/, "")

    const probes: Array<{ content: string; match: RegExp }> = [
      { content: "What odds do I have on Lemberg?", match: /can't isolate/i },
      { content: "Should I attack them?", match: /can't isolate/i },
      { content: "Atlantis", match: /can't read that as a map question/i },
      { content: "What are the odds for the Moon Army?", match: /can't read that as a map question/i },
      { content: "Moon Army into Kielce — what are the odds?", match: /can't read that as a map question/i },
    ]
    for (const probe of probes) {
      const result = await coachCampaign({
        state: createInitialState("normal"),
        log: [],
        messages: [{ role: "user", content: probe.content }],
        queuedOrders: [],
      })
      expect(result.reply, probe.content).toMatch(probe.match)
      expect(result.reply, probe.content).not.toMatch(/:\s*1\b/)
      expect(result.reply, probe.content).not.toContain(substitutedFigure + ":1")
      expect(result.reply, probe.content).not.toMatch(/Memel|Königsberg|Konigsberg/i)
      expect(result.reply, probe.content).not.toMatch(/strongest contact/i)
      expect(result.stance).toMatch(/^(probe|warn|confirm|brief)$/)
    }
  })

  it("answers who-won-the-war from the campaign standing, with no canned line", async () => {
    const result = await coachCampaign({
      state: createInitialState("normal"),
      log: [],
      messages: [{ role: "user", content: "Who won the war?" }],
      queuedOrders: [],
    })
    expect(result.reply).toMatch(/No verdict yet/i)
    expect(result.reply).toMatch(/fortnights/)
    expect(result.reply).not.toMatch(/Białystok|Bialystok/i)
    expect(result.reply).not.toMatch(/strongest contact/i)
    expect(result.reply).not.toMatch(/:\s*1\b/)
    expect(result.stance).toBe("brief")
  })

  it("still quotes the generic candidate only for genuine best/odds asks", async () => {
    const result = await coachCampaign({
      state: createInitialState("normal"),
      log: [],
      messages: [{ role: "user", content: "What is the best attack this fortnight?" }],
      queuedOrders: [],
    })
    expect(result.reply).not.toMatch(/can't isolate/i)
    expect(result.reply).not.toMatch(/can't read that as a map question/i)
  })

  it("injects question-focus, since-last-turn, and unguarded lines into GAME_FACTS", () => {
    const map = staffMap(emptiedKrakowState())
    const lines = renderAdvisorGameFacts(map, [], null, {
      latestUserMessage: "Krakow is safe, right? I can leave it empty?",
      log: [controlChangeRecord],
    })
    const blob = lines.join("\n")
    expect(lines.length).toBeLessThanOrEqual(12)
    expect(blob).toContain("Question focus:")
    expect(blob).toMatch(/Krak/)
    expect(blob).toContain("empty of Central formations")
    expect(blob).toMatch(/Threat:/)
    expect(blob).toContain("Since last turn (fortnight 1, 2 May 1915)")
    expect(blob).toContain("Lemberg passed to the Central Powers")
    expect(blob).toContain("Unguarded Central provinces:")
  })
})
