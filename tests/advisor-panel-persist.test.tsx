// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { readFileSync } from "node:fs"
import { AdvisorPanel } from "@/components/advisor-panel"
import { createInitialState } from "@/lib/data/scenario"

function setTextareaValue(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set
  setter?.call(el, value)
  el.dispatchEvent(new Event("input", { bubbles: true }))
}

describe("AdvisorPanel state retention", () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
    sessionStorage.clear()
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
    sessionStorage.clear()
    vi.unstubAllGlobals()
  })

  it("keeps phone TabsContent and desktop FloatingWindow mounted while filed", () => {
    const app = readFileSync("components/game-app.tsx", "utf8")
    expect(app).toMatch(/TabsContent value="advisor" keepMounted/)
    expect(app).toMatch(/!win\.open && win\.id !== "advisor"/)
    expect(app).toMatch(/keepMounted\s*\n\s*x=\{win\.x\}/)
    const paper = readFileSync("components/floating-window.tsx", "utf8")
    expect(paper).toMatch(/keepMounted/)
    expect(paper).toMatch(/data-floating-window-kept/)
  })

  it("keeps draft, reply, and highlights after open=false then open=true", async () => {
    const state = createInitialState()
    const onHighlights = vi.fn()
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          reply: "Your queue presses Kielce. Engine odds are on the dispatch.",
          source: "rules",
          unavailable: false,
          followUp: "Do you want one column only?",
          highlights: [{ provinceId: "kielce", uiId: "queued-orders" }],
          ordersClosed: false,
        }),
      ),
    )

    function render(open: boolean) {
      root.render(
        <AdvisorPanel
          open={open}
          embedded
          gameId={"a".repeat(32)}
          state={state}
          queue={[]}
          selectedProvinceId={null}
          closed={false}
          epoch={1}
          onClose={() => {}}
          onHighlights={onHighlights}
        />,
      )
    }

    await act(async () => {
      render(true)
    })

    const starterBtn = host.querySelector("[data-testid^=advisor-starter-]") as HTMLButtonElement
    expect(starterBtn).toBeTruthy()

    await act(async () => {
      starterBtn.click()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(host.querySelector('[data-testid="advisor-reply"]')?.textContent).toContain("Kielce")
    expect(host.querySelector('[data-testid="advisor-suggestion"]')).toBeNull()
    expect(host.querySelector('[data-testid="advisor-follow-up"]')?.textContent).toContain("column")
    expect(onHighlights).toHaveBeenCalled()

    await act(async () => {
      const draft = host.querySelector('[data-testid="advisor-input"]') as HTMLTextAreaElement
      setTextareaValue(draft, "And then Lemberg?")
    })
    expect((host.querySelector('[data-testid="advisor-input"]') as HTMLTextAreaElement).value).toBe(
      "And then Lemberg?",
    )

    await act(async () => {
      render(false)
    })
    expect(host.querySelector('[data-testid="advisor-panel"]')).toBeNull()

    await act(async () => {
      render(true)
    })

    expect(host.querySelector('[data-testid="advisor-reply"]')?.textContent).toContain("Kielce")
    expect(host.querySelector('[data-testid="advisor-suggestion"]')).toBeNull()
    expect((host.querySelector('[data-testid="advisor-input"]') as HTMLTextAreaElement).value).toBe(
      "And then Lemberg?",
    )
  })

  it("restores the coach stance from history and never leaves the stance field absent", async () => {
    const state = createInitialState()
    sessionStorage.setItem(
      "ostfront-advisor-v1",
      JSON.stringify([
        { role: "user", content: "Is Krakow safe?", followUp: null },
        {
          role: "advisor",
          content: "No — Krakow is empty of Central formations.",
          followUp: null,
          highlights: [{ provinceId: "krakow" }],
          stance: "warn",
        },
        { role: "advisor", content: "Older reply stored before stances persisted.", followUp: null },
      ]),
    )
    await act(async () => {
      root.render(
        <AdvisorPanel
          open
          embedded
          gameId={"a".repeat(32)}
          state={state}
          queue={[]}
          selectedProvinceId={null}
          closed={false}
          epoch={1}
          onClose={() => {}}
          onHighlights={() => {}}
        />,
      )
    })
    const replies = host.querySelectorAll('[data-testid="advisor-reply"]')
    expect(replies).toHaveLength(2)
    expect(replies[0]?.getAttribute("data-coach-stance")).toBe("warn")
    // Legacy stored reply without a stance still renders a valid stance field.
    expect(replies[1]?.getAttribute("data-coach-stance")).toBe("brief")
    for (const reply of replies) {
      expect(reply.getAttribute("data-coach-stance")).not.toBe("absent")
    }
  })

  it("clears busy state and shows a retryable message when the advisor call times out", async () => {
    vi.useFakeTimers()
    const state = createInitialState()
    const onHighlights = vi.fn()
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          const signal = init?.signal
          if (!signal) {
            reject(new Error("missing abort signal"))
            return
          }
          const fail = () => reject(new DOMException("Aborted", "AbortError"))
          if (signal.aborted) {
            fail()
            return
          }
          signal.addEventListener("abort", fail, { once: true })
        })
      }),
    )

    await act(async () => {
      root.render(
        <AdvisorPanel
          open
          embedded
          gameId={"a".repeat(32)}
          state={state}
          queue={[]}
          selectedProvinceId={null}
          closed={false}
          epoch={1}
          onClose={() => {}}
          onHighlights={onHighlights}
        />,
      )
    })

    const starterBtn = host.querySelector("[data-testid^=advisor-starter-]") as HTMLButtonElement
    await act(async () => {
      starterBtn.click()
    })

    const send = () => host.querySelector('[data-testid="advisor-send"]') as HTMLButtonElement
    expect(send().disabled).toBe(true)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(33_000)
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(host.querySelector('[data-testid="advisor-request-error"]')?.textContent).toMatch(
      /didn't answer|Try again/i,
    )
    expect(host.querySelector('[data-testid="advisor-retry"]')).not.toBeNull()
    expect(send().disabled).toBe(true) // disabled while draft empty
    await act(async () => {
      const draft = host.querySelector('[data-testid="advisor-input"]') as HTMLTextAreaElement
      setTextareaValue(draft, "Retry please")
    })
    expect(send().disabled).toBe(false)
    vi.useRealTimers()
  })
})
