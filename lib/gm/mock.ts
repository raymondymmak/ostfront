import { stavkaTurn } from "@/lib/ai/stavka"
import type { GameState, GMTurn, PlayerOrder } from "@/lib/types"

/** Deterministic Stavka. Live fortnights always use this opponent, even when model keys are set. */
export function mockAiTurn(state: GameState, orders: PlayerOrder[]): GMTurn {
  return stavkaTurn(state, orders)
}
