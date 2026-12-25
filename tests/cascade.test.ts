import { beforeEach, describe, expect, it, vi } from "vitest"
import { createInitialState } from "@/lib/data/scenario"
import {
  planCascade,
  shouldEscalateOnRejections,
} from "@/lib/gm/cascade"
import { formatGmDebug } from "@/lib/gm/debug"
import { classifyLlmError, resolveLlmModels, type LlmFailure } from "@/lib/gm/llm"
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
    const spy = vi.spyOn(llm, "llmAiTurn").mockResolvedValue({
      ok: true,
      turn: {
        narration: "Staff notes.",
        proposals: [],
        events: [],
        diplomacy: [],
      },
      latencyMs: 12,
      zodIssueCount: 0,
    })

    const { fetchGmWithCascade } = await import("@/lib/gm/cascade")
    const state = createInitialState()
    const result = await fetchGmWithCascade(state, [], { proposals: [], notes: [] })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.warning).toBeUndefined()
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]?.[2]).toMatchObject({ timeoutMs: 45_000 })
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
      const spy = vi.spyOn(llm, "llmAiTurn").mockResolvedValue({
        ok: true,
        turn: { narration: "Staff notes.", proposals: [], events: [], diplomacy: [] },
        latencyMs: 12,
        zodIssueCount: 0,
      })
      const { fetchGmWithCascade } = await import("@/lib/gm/cascade")
      await fetchGmWithCascade(createInitialState(), [], { proposals: [], notes: [] })
      expect(spy.mock.calls[0]?.[2]).toMatchObject({ model: "cheap-model", timeoutMs: 45_000 })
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
    const spy = vi.spyOn(llm, "llmAiTurn").mockResolvedValue({
      ok: true,
      turn: { narration: "Staff notes.", proposals: [], events: [], diplomacy: [] },
      latencyMs: 12,
      zodIssueCount: 0,
    })
    const { fetchGmWithCascade } = await import("@/lib/gm/cascade")
    await fetchGmWithCascade(createInitialState(), [], { proposals: [], notes: [] })
    expect(spy.mock.calls[0]?.[2]).toMatchObject({ timeoutMs: 8_000 })
    spy.mockRestore()
  })

  it("names a timeout on the LLM path and keeps the staff-simulation fallback", async () => {
    const llm = await import("@/lib/gm/llm")
    vi.spyOn(llm, "llmAiTurn").mockResolvedValue(
      failed({
        kind: "timeout",
        latencyMs: 14002,
        abortReason: "The operation was aborted due to timeout",
      }),
    )
    const { fetchGmWithCascade } = await import("@/lib/gm/cascade")
    const result = await fetchGmWithCascade(createInitialState(), [], { proposals: [], notes: [] })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.warning).toBe("The game master could not be reached (timeout).")
    expect(formatGmDebug(result.debug)).toBe(
      "debug: path llm · abort: The operation was aborted due to timeout · 14002ms · model cheap-model (LLM_MODEL) · provider openrouter · http none · content n/a · fallback staff simulation",
    )
  })

  it("records the HTTP status and an empty body without the response payload", async () => {
    const llm = await import("@/lib/gm/llm")
    vi.spyOn(llm, "llmAiTurn").mockResolvedValue(
      failed({
        kind: "http",
        latencyMs: 420,
        httpStatus: 502,
        content: "n/a",
        abortReason: "LLM HTTP 502",
        message: "LLM HTTP 502",
      }),
    )
    const { fetchGmWithCascade } = await import("@/lib/gm/cascade")
    const result = await fetchGmWithCascade(createInitialState(), [], { proposals: [], notes: [] })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.warning).toBe("The game master could not be reached (HTTP 502).")
    const debug = formatGmDebug(result.debug)
    expect(debug).toContain("path llm")
    expect(debug).toContain("http 502")
    expect(debug).toContain("420ms")
    expect(debug).toContain("model cheap-model (LLM_MODEL)")
    expect(debug).toContain("content n/a")
    expect(debug).toContain("fallback staff simulation")
    expect(debug).not.toMatch(/sk-|Bearer|LLM_API_KEY/)
  })

  it("marks null content as empty", async () => {
    const llm = await import("@/lib/gm/llm")
    vi.spyOn(llm, "llmAiTurn").mockResolvedValue(
      failed({
        kind: "empty",
        latencyMs: 800,
        content: "empty",
        abortReason: "empty message",
      }),
    )
    const { fetchGmWithCascade } = await import("@/lib/gm/cascade")
    const result = await fetchGmWithCascade(createInitialState(), [], { proposals: [], notes: [] })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.warning).toBe("The game master could not be reached (empty response).")
    const debug = formatGmDebug(result.debug)
    expect(debug).toContain("content empty")
    expect(debug).toContain("800ms")
    expect(debug).toContain("fallback staff simulation")
  })

  it("labels a failed strong-model retry as the cascade path", async () => {
    process.env.LLM_MODEL_STRONG = "strong-model"
    const llm = await import("@/lib/gm/llm")
    vi.spyOn(llm, "llmAiTurn")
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
    const { fetchGmWithCascade } = await import("@/lib/gm/cascade")
    const result = await fetchGmWithCascade(createInitialState(), [], { proposals: [], notes: [] })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.warning).toBe("Game master could not produce valid JSON.")
    expect(formatGmDebug(result.debug)).toBe(
      "debug: path cascade · abort: The operation was aborted due to timeout (after zod) · 10100ms · model strong-model (LLM_MODEL_STRONG) · provider openrouter · http none · content n/a · fallback staff simulation",
    )
  })

  it("does not call the turn model from playTurn even when a key is set", async () => {
    const llm = await import("@/lib/gm/llm")
    const spy = vi.spyOn(llm, "llmAiTurn").mockResolvedValue({
      ok: true,
      turn: { narration: "Staff notes.", proposals: [], events: [], diplomacy: ["Model line."] },
      latencyMs: 30,
      zodIssueCount: 0,
    })
    const { playTurn } = await import("@/lib/gm")
    const { record } = await playTurn(createInitialState(), [])
    expect(spy).not.toHaveBeenCalled()
    expect(record.gmSource).toBe("mock")
    expect(record.warning).toBeUndefined()
    expect(record.gmDebug).toBeUndefined()
    expect(record.diplomacy).not.toContain("Model line.")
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
