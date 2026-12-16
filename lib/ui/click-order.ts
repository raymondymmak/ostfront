/** Pure click-to-order state shared by the MapLibre and SVG-fallback maps. */

export type ClickOrderState = { pendingId: string | null }

export type ClickOrderResult =
  | { action: "select"; pendingId: string }
  | { action: "clear"; pendingId: null }
  | { action: "order"; pendingId: null; from: string; to: string }

/**
 * Click a province to arm it as the order origin, then click a target to
 * queue the order (the shell still validates with `previewMarch`).
 * Clicking the armed province again disarms. Dragging is handled separately
 * by the maps and clears any armed origin via {@link clearedClickOrder}.
 */
export function clickProvince(state: ClickOrderState, provinceId: string): ClickOrderResult {
  if (!state.pendingId) return { action: "select", pendingId: provinceId }
  if (state.pendingId === provinceId) return { action: "clear", pendingId: null }
  return { action: "order", pendingId: null, from: state.pendingId, to: provinceId }
}

export function clearedClickOrder(): ClickOrderState {
  return { pendingId: null }
}

/**
 * An armed origin stops being armed once an order from it is queued (by
 * click, drag, chip, or the Province panel neighbour button). The next map
 * click then selects/arms that province instead of ordering from the old
 * origin — so click-select and click-order never fight each other.
 */
export function armedClickOrigin(
  pendingId: string | null,
  queuedOrders: readonly { from: string }[],
  selectedId?: string | null,
): string | null {
  if (!pendingId) return null
  // Arming always selects its origin; a stale armed id from before a
  // reload/selection change (selectedId no longer matches) is not armed.
  if (selectedId !== undefined && selectedId !== pendingId) return null
  return queuedOrders.some((order) => order.from === pendingId) ? null : pendingId
}
