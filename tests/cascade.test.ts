import { beforeEach, describe, expect, it, vi } from "vitest"
import { createInitialState } from "@/lib/data/scenario"
import { resolveTurn } from "@/lib/engine/turn"
import {
  buildStaffTurn,
  planCascade,
  shouldEscalateOnRejections,
} from "@/lib/gm/cascade"
import { formatGmDebug } from "@/lib/gm/debug"
import { classifyLlmError, resolveLlmModels, type LlmFailure } from "@/lib/gm/llm"
import { mockAiTurn } from "@/lib/gm/mock"
import type { PlayerOrder } from "@/lib/types"

function failed(partial: Partial<LlmFailure> & Pick<LlmFailure, "kind" | "latencyMs" | "abortReason">): LlmFailure {
  return {
    ok: false,
    message: partial.abortReason,
    httpStatus: null,
    content: partial.kind === "empty" ? "empty" : partial.kind === "zod" ? "present" : "n/a",
    ...partial,
  }
}

const NARRATIVE = {
  narration: "Stavka's orders were carried out. The front held.",
  diplomacy: ["Quiet."],
  press: [] as string[],
}

function narrativeInput(state = createInitialState(), orders: PlayerOrder[] = []) {
  const staff = mockAiTurn(state, orders)
  const gm = buildStaffTurn(state, staff, { proposals: [], notes: [] })
  const { record } = resolveTurn(structuredClone(state), gm)
  return { opening: state, orders, staff, record }
}

describe("cascade planning", () => {
  beforeEach(() => {
    delete process.env.LLM_MODEL_STRONG
    delete process.env.OPENAI_API_KEY
    process.env.LLM_MODEL = "cheap-model"
  })

  it("uses the cheap model for routine turns when no strong model is set", () => {
    const state = createInitialState()
    const plan = planCascade(state, [], resolveLlmModels())
    expect(plan.tier).toBe("routine")
    expect(plan.primaryModel).toBe("cheap-model")
    expect(plan.mayEscalate).toBe(false)
  })

  it("starts on the strong model for important turns when configured", () => {
    process.env.LLM_MODEL_STRONG = "strong-model"
    const state = createInitialState()
    const kielce = state.provinces.find((province) => province.id === "kielce")!
    const orders: PlayerOrder[] = [
      {
        type: "attack",
        from: "kielce",
        target: "warszawa",
        unitIds: kielce.units.map((unit) => unit.id),
      },
    ]
    const plan = planCascade(state, orders, resolveLlmModels())
    expect(plan.tier).not.toBe("routine")
    expect(plan.primaryModel).toBe("strong-model")
    expect(plan.mayEscalate).toBe(false)
  })

  it("allows one escalation from cheap to strong on routine turns", () => {
    process.env.LLM_MODEL_STRONG = "strong-model"
    const state = createInitialState()
    const plan = planCascade(state, [], resolveLlmModels())
    expect(plan.primaryModel).toBe("cheap-model")
    expect(plan.mayEscalate).toBe(true)
    expect(plan.escalationModel).toBe("strong-model")
  })

  it("escalates when rejection rate exceeds the threshold", () => {
    expect(shouldEscalateOnRejections(0.31)).toBe(true)
    expect(shouldEscalateOnRejections(0.3)).toBe(false)
    expect(shouldEscalateOnRejections(0)).toBe(false)
  })
})

describe("fetchGmWithCascade", () => {
  beforeEach(() => {
    vi.resetModules()
    delete process.env.OPENAI_API_KEY
    process.env.LLM_API_KEY = "test-key"
    process.env.LLM_MODEL = "cheap-model"
    delete process.env.LLM_MODEL_STRONG
    delete process.env.LLM_TIMEOUT_MS
    delete process.env.GM_BUDGET_MS
  })

  it("does not call the model twice when the first reply is valid", async () => {
    const llm = await import("@/lib/gm/llm")
    const spy = vi.spyOn(llm, "llmNarrativeTurn").mockResolvedValue({
      ok: true,
      narrative: NARRATIVE,
      latencyMs: 12,
      zodIssueCount: 0,
    })

    const { fetchGmWithCascade } = await import("@/lib/gm/cascade")
    const result = await fetchGmWithCascade(narrativeInput())
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.warning).toBeUndefined()
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]?.[1]).toMatchObject({ timeoutMs: 45_000 })
    spy.mockRestore()
  })

  it("reserves half the budget when a strong model can retry", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2024-06-01T00:00:00.000Z"))
    try {
      process.env.LLM_MODEL_STRONG = "strong-model"
      process.env.LLM_TIMEOUT_MS = "50000"
      process.env.GM_BUDGET_MS = "90000"
      const llm = await import("@/lib/gm/llm")
      const spy = vi.spyOn(llm, "llmNarrativeTurn").mockResolvedValue({
        ok: true,
        narrative: NARRATIVE,
        latencyMs: 12,
        zodIssueCount: 0,
      })
      const { fetchGmWithCascade } = await import("@/lib/gm/cascade")
      await fetchGmWithCascade(narrativeInput())
      expect(spy.mock.calls[0]?.[1]).toMatchObject({ model: "cheap-model", timeoutMs: 45_000 })
      expect(spy).toHaveBeenCalledTimes(1)
      spy.mockRestore()
    } finally {
      vi.useRealTimers()
    }
  })

  it("honors LLM_TIMEOUT_MS and GM_BUDGET_MS", async () => {
    process.env.LLM_TIMEOUT_MS = "8000"
    process.env.GM_BUDGET_MS = "20000"
    const llm = await import("@/lib/gm/llm")
    const spy = vi.spyOn(llm, "llmNarrativeTurn").mockResolvedValue({
      ok: true,
      narrative: NARRATIVE,
      latencyMs: 12,
      zodIssueCount: 0,
    })
    const { fetchGmWithCascade } = await import("@/lib/gm/cascade")
    await fetchGmWithCascade(narrativeInput())
    expect(spy.mock.calls[0]?.[1]).toMatchObject({ timeoutMs: 8_000 })
    spy.mockRestore()
  })

  it("names a timeout on the LLM path and keeps the staff-simulation fallback", async () => {
    const llm = await import("@/lib/gm/llm")
    vi.spyOn(llm, "llmNarrativeTurn").mockResolvedValue(
      failed({
        kind: "timeout",
        latencyMs: 14002,
        abortReason: "The operation was aborted due to timeout",
      }),
    )
    const { playTurn } = await import("@/lib/gm")
    const { record } = await playTurn(createInitialState(), [])
    expect(record.gmSource).toBe("mock")
    expect(record.warning).toBe(
      "The game master could not be reached (timeout). Stavka's chronicle text was kept.",
    )
    expect(record.gmDebug).toBe(
      "debug: path llm · abort: The operation was aborted due to timeout · 14002ms · model cheap-model (LLM_MODEL) · provider openrouter · http none · content n/a · fallback staff simulation",
    )
  })

  it("records the HTTP status and an empty body without the response payload", async () => {
    const llm = await import("@/lib/gm/llm")
    vi.spyOn(llm, "llmNarrativeTurn").mockResolvedValue(
      failed({
        kind: "http",
        latencyMs: 420,
        httpStatus: 502,
        content: "n/a",
        abortReason: "LLM HTTP 502",
        message: "LLM HTTP 502",
      }),
    )
    const { playTurn } = await import("@/lib/gm")
    const { record } = await playTurn(createInitialState(), [])
    expect(record.warning).toBe(
      "The game master could not be reached (HTTP 502). Stavka's chronicle text was kept.",
    )
    expect(record.gmDebug).toContain("path llm")
    expect(record.gmDebug).toContain("http 502")
    expect(record.gmDebug).toContain("420ms")
    expect(record.gmDebug).toContain("model cheap-model (LLM_MODEL)")
    expect(record.gmDebug).toContain("content n/a")
    expect(record.gmDebug).toContain("fallback staff simulation")
    expect(record.gmDebug).not.toMatch(/sk-|Bearer|LLM_API_KEY/)
  })

  it("marks null content as empty", async () => {
    const llm = await import("@/lib/gm/llm")
    vi.spyOn(llm, "llmNarrativeTurn").mockResolvedValue(
      failed({
        kind: "empty",
        latencyMs: 800,
        content: "empty",
        abortReason: "empty message",
      }),
    )
    const { playTurn } = await import("@/lib/gm")
    const { record } = await playTurn(createInitialState(), [])
    expect(record.warning).toBe(
      "The game master could not be reached (empty response). Stavka's chronicle text was kept.",
    )
    expect(record.gmDebug).toContain("content empty")
    expect(record.gmDebug).toContain("800ms")
    expect(record.gmDebug).toContain("fallback staff simulation")
  })

  it("labels a failed strong-model retry as the cascade path", async () => {
    process.env.LLM_MODEL_STRONG = "strong-model"
    const llm = await import("@/lib/gm/llm")
    vi.spyOn(llm, "llmNarrativeTurn")
      .mockResolvedValueOnce(
        failed({
          kind: "zod",
          latencyMs: 1100,
          content: "present",
          abortReason: "LLM JSON failed validation",
          zodIssueCount: 2,
        }),
      )
      .mockResolvedValueOnce(
        failed({
          kind: "timeout",
          latencyMs: 9000,
          abortReason: "The operation was aborted due to timeout",
        }),
      )
    const { playTurn } = await import("@/lib/gm")
    const { record } = await playTurn(createInitialState(), [])
    expect(record.warning).toBe(
      "Game master could not produce valid JSON. Stavka's chronicle text was kept.",
    )
    expect(record.gmDebug).toBe(
      "debug: path cascade · abort: The operation was aborted due to timeout (after zod) · 10100ms · model strong-model (LLM_MODEL_STRONG) · provider openrouter · http none · content n/a · fallback staff simulation",
    )
  })

  it("writes LLM chronicle text after Stavka orders resolve", async () => {
    const llm = await import("@/lib/gm/llm")
    const spy = vi.spyOn(llm, "llmNarrativeTurn").mockResolvedValue({
      ok: true,
      narrative: NARRATIVE,
      latencyMs: 30,
      zodIssueCount: 0,
    })
    const { playTurn } = await import("@/lib/gm")
    const state = createInitialState()
    const canned = await playTurn(structuredClone(state), [])
    spy.mockClear()
    process.env.LLM_API_KEY = "test-key"
    const played = await playTurn(structuredClone(state), [])
    expect(spy).toHaveBeenCalledTimes(1)
    const context = spy.mock.calls[0]?.[0]
    expect(context?.staff.proposals).toEqual(mockAiTurn(state, []).proposals)
    expect(context?.record.resolutions).toEqual(canned.record.resolutions)
    expect(played.record.gmSource).toBe("llm")
    expect(played.record.narration).toBe(NARRATIVE.narration)
    expect(played.record.diplomacy).toEqual(["Quiet."])
    expect(played.record.resolutions).toEqual(canned.record.resolutions)
    expect(played.record.warning).toBeUndefined()
    expect(played.record.gmDebug).toBeUndefined()
    spy.mockRestore()
  })
})

describe("gm failure debug", () => {
  it("classifies an abort timeout and strips secrets from an HTTP body", () => {
    const aborted = new Error("The operation was aborted due to timeout")
    aborted.name = "AbortError"
    const timeout = classifyLlmError(aborted, 14002)
    expect(timeout.kind).toBe("timeout")
    expect(timeout.abortReason).toBe("The operation was aborted due to timeout")
    expect(timeout.httpStatus).toBeNull()
    expect(timeout.content).toBe("n/a")
    expect(timeout.latencyMs).toBe(14002)

    const leaked = new Error('LLM HTTP 401: {"api_key":"sk-supersecretvalue","prompt":"system"}')
    const http = classifyLlmError(leaked, 90)
    expect(http.kind).toBe("http")
    expect(http.httpStatus).toBe(401)
    expect(http.abortReason).toBe("LLM HTTP 401")
    expect(JSON.stringify(http)).not.toContain("sk-")
    expect(JSON.stringify(http)).not.toContain("prompt")

    const empty = classifyLlmError(new Error("LLM returned an empty message"), 15)
    expect(empty.kind).toBe("empty")
    expect(empty.content).toBe("empty")
  })

  it("redacts keys inside the player-facing debug line", () => {
    const line = formatGmDebug({
      path: "llm",
      reason: "LLM HTTP 401: Bearer sk-supersecretvalue",
      elapsedMs: 12.6,
      model: "gpt-4o-mini",
      modelEnv: "LLM_MODEL",
      httpStatus: 401,
      content: "n/a",
      fallback: "staff-simulation",
    })
    expect(line).toContain("path llm")
    expect(line).toContain("13ms")
    expect(line).toContain("model gpt-4o-mini (LLM_MODEL)")
    expect(line).toContain("http 401")
    expect(line).toContain("content n/a")
    expect(line).toContain("fallback staff simulation")
    expect(line).not.toContain("sk-")
    expect(line).not.toContain("Bearer sk-")
    expect(line).toContain("[redacted]")
  })
})
