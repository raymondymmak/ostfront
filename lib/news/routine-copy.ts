import { battleRoutineLine } from "@/lib/news/battle"
import type { TurnRecord } from "@/lib/types"

function compressRoutineLine(line: string): string {
  const trimmed = line.replace(/\s+/g, " ").trim()
  const overCap = trimmed.match(/^(.+?): (\d+) strength exceeds supply capacity (\d+)/)
  if (overCap) return `${overCap[1]} over supply: ${overCap[2]}/${overCap[3]}`
  const below = trimmed.match(/^(.+?) drops below supply (\d+)\./)
  if (below) return `${below[1]} below supply ${below[2]}`
  const income = trimmed.match(/^(.+?) collect (\d+) manpower and (\d+) industry\./)
  if (income) return `${income[1]}: +${income[2]} mp, +${income[3]} ip`
  const cut = trimmed.match(/^(.+?) is cut off this fortnight/)
  if (cut) return `${cut[1]} cut off this fortnight`
  return trimmed
}

/** Battle rows carry the compact loss line; the timeline styles them prominent. */
export function isBattleRoutineLine(line: string): boolean {
  return /Ours −\d+/.test(line)
}

/** Supply notices are the spam-prone family collapsed by `routineLog`. */
export function isSupplyRoutineLine(line: string): boolean {
  return !isBattleRoutineLine(line) && /supply|cut off/i.test(line)
}

function supplyFamily(line: string): string {
  if (/over supply/i.test(line)) return "over"
  if (/below supply/i.test(line)) return "below"
  if (/cut off/i.test(line)) return "cutoff"
  return "supply"
}

function categorizedLines(record: TurnRecord): { battles: string[]; other: string[]; supply: string[] } {
  const battles: string[] = []
  const other: string[] = []
  const supply: string[] = []
  const seen = new Set<string>()
  const push = (line: string) => {
    if (seen.has(line)) return
    seen.add(line)
    if (isBattleRoutineLine(line)) battles.push(line)
    else if (isSupplyRoutineLine(line)) supply.push(line)
    else other.push(line)
  }
  for (const item of record.resolutions) {
    if (item.status !== "applied") continue
    if (item.battle) {
      push(battleRoutineLine(item.battle, item.summary))
      continue
    }
    if (/income|treasury|raised|arrives|build/i.test(item.summary)) {
      push(compressRoutineLine(item.summary))
    }
  }
  for (const line of record.logistics) {
    if (
      /collect \d+ manpower/i.test(line) ||
      /reinforc/i.test(line) ||
      /refit/i.test(line) ||
      /supply|cut off|revolt|exceeds supply capacity|drops below supply/i.test(line)
    ) {
      push(compressRoutineLine(line))
    }
  }
  return { battles, other, supply }
}

const MAX_SUPPLY_PER_FAMILY = 2
const MAX_BATTLES = 6
const MAX_ROWS = 8

/**
 * Compact routine rows for one fortnight: battles first (never pushed out
 * by supply spam), then income/other, then supply notices collapsed to at
 * most two per family with a single "+N more supply notices" summary.
 */
export function routineLog(record: TurnRecord): string[] {
  const { battles, other, supply } = categorizedLines(record)
  const out: string[] = [...battles.slice(0, MAX_BATTLES)]
  for (const line of other) {
    if (out.length >= MAX_ROWS) break
    out.push(line)
  }
  const perFamily = new Map<string, number>()
  let collapsed = 0
  for (const line of supply) {
    const family = supplyFamily(line)
    const count = perFamily.get(family) ?? 0
    if (count >= MAX_SUPPLY_PER_FAMILY) {
      collapsed += 1
      continue
    }
    perFamily.set(family, count + 1)
    if (out.length < MAX_ROWS) out.push(line)
    else collapsed += 1
  }
  if (collapsed > 0 && out.length < MAX_ROWS) {
    out.push(`+${collapsed} more supply notice${collapsed === 1 ? "" : "s"} this fortnight`)
  }
  return out.slice(0, MAX_ROWS)
}

export type RoutineGroup = { turn: number; date: string; lines: string[] }

/**
 * All fortnights, newest first, for the Log drawer. A supply notice already
 * shown in an earlier fortnight is not repeated in later ones (battles are
 * never deduped across turns).
 */
export function routineLogByTurn(log: TurnRecord[]): RoutineGroup[] {
  const seenSupply = new Set<string>()
  const chronological = [...log].map((record) => {
    const lines = routineLog(record).filter((line) => {
      if (!isSupplyRoutineLine(line)) return true
      if (seenSupply.has(line)) return false
      seenSupply.add(line)
      return true
    })
    return { turn: record.turn, date: record.date, lines }
  })
  return chronological.reverse().filter((group) => group.lines.length > 0)
}
