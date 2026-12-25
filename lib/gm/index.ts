import { rebindState } from "@/lib/data/scenario"
import { resolveTurn } from "@/lib/engine/turn"
import { buildStaffTurn, fetchGmWithCascade } from "@/lib/gm/cascade"
import { formatGmDebug } from "@/lib/gm/debug"
import { interpretOrders } from "@/lib/gm/interpret"
import { llmConfigured } from "@/lib/gm/llm"
import { mockAiTurn } from "@/lib/gm/mock"
import type {
  GameState,
  PlayerOrder,
  TurnNarrative,
  TurnRecord,
} from "@/lib/types"

/**
 * Close a fortnight: Stavka locks Russian orders, the engine resolves, then
 * a model may rewrite chronicle text from those facts. Moves never wait on
 * the model. Timeout, failure, or no key keeps Stavka's canned text.
 */
export async function playTurn(
  state: GameState,
  orders: PlayerOrder[],
): Promise<{ state: GameState; record: TurnRecord }> {
  const rebound = rebindState(state)
  const interpreted = interpretOrders(rebound, orders)
  const staff = mockAiTurn(rebound, orders)
  const gm = buildStaffTurn(rebound, staff, interpreted)
  const resolved = resolveTurn(rebound, gm, {
    notes: interpreted.notes,
    gmSource: "mock",
  })

  if (!llmConfigured()) return resolved

  const fetched = await fetchGmWithCascade({
    opening: rebound,
    orders,
    staff,
    record: resolved.record,
  })
  if (fetched.ok) {
    return {
      state: resolved.state,
      record: applyNarrative(resolved.record, fetched.narrative, fetched.warning),
    }
  }

  return {
    state: resolved.state,
    record: {
      ...resolved.record,
      warning: `${fetched.warning} Stavka's chronicle text was kept.`,
      gmDebug: formatGmDebug(fetched.debug),
    },
  }
}

function applyNarrative(
  record: TurnRecord,
  narrative: TurnNarrative,
  warning?: string,
): TurnRecord {
  const narration = narrative.narration.trim() || record.narration
  const diplomacy = narrative.diplomacy.map((line) => line.trim()).filter(Boolean).slice(0, 2)
  const press = narrative.press.map((line) => line.trim()).filter(Boolean)
  return {
    ...record,
    narration,
    diplomacy: diplomacy.length ? diplomacy : record.diplomacy,
    events: record.events.map((item, index) =>
      press[index] ? { ...item, summary: press[index]! } : item,
    ),
    gmSource: "llm",
    warning,
  }
}
