import { rebindState } from "@/lib/data/scenario"
import { resolveTurn } from "@/lib/engine/turn"
import { buildStaffTurn } from "@/lib/gm/cascade"
import { interpretOrders } from "@/lib/gm/interpret"
import { mockAiTurn } from "@/lib/gm/mock"
import type {
  GameState,
  PlayerOrder,
  TurnRecord,
} from "@/lib/types"

/**
 * Close a fortnight from Stavka alone.
 * Model keys still drive the Chief of Staff and the teach coach.
 * The turn path does not wait on a provider: live LLM output was only
 * diplomacy flavour, while Stavka already writes orders, narration, and events.
 */
export async function playTurn(
  state: GameState,
  orders: PlayerOrder[],
): Promise<{ state: GameState; record: TurnRecord }> {
  const rebound = rebindState(state)
  const interpreted = interpretOrders(rebound, orders)
  const staff = mockAiTurn(rebound, orders)
  const gm = buildStaffTurn(rebound, staff, interpreted)

  return resolveTurn(rebound, gm, {
    notes: interpreted.notes,
    gmSource: "mock",
  })
}
