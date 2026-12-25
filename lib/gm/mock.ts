import { stavkaTurn } from "@/lib/ai/stavka"
import type { GameState, GMTurn, PlayerOrder } from "@/lib/types"

/** Deterministic Stavka. Live fortnights always take Russian orders from this opponent. */
export function mockAiTurn(state: GameState, orders: PlayerOrder[]): GMTurn {
  return stavkaTurn(state, orders)
}
