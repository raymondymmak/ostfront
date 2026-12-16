export type FortDisplay = {
  current: number
  pending: number
  effective: number
  max: 3
  /** Effective (current + pending) fort level has reached the cap. */
  complete: boolean
  /** One consistent line for the panel; never shows two different levels. */
  text: string
}

/**
 * Fortification display from engine fields as-is: `fort` is the level now,
 * `fortPending` levels finish next fortnight. The panel and the fortify
 * button reason both read this so "2 / 3" can never sit beside
 * "Fortified to level 3" for the same province.
 */
export function fortDisplay(province: { fort: number; fortPending?: number }): FortDisplay {
  const current = Math.max(0, Math.min(3, province.fort))
  const pending = Math.max(0, Math.min(3 - current, province.fortPending ?? 0))
  const effective = current + pending
  const complete = effective >= 3
  const text = complete
    ? pending > 0
      ? `Fortification 3 / 3 · level ${current} now, level 3 next fortnight`
      : `Fortification 3 / 3 · fortified to level 3`
    : `Fortification ${effective} / 3`
  return { current, pending, effective, max: 3, complete, text }
}
