"use client"

import { Check } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import { fortDisplay } from "@/lib/ui/fort-display"
import { objectiveDisplay } from "@/lib/ui/objective-display"
import { ordersLocked } from "@/lib/finale"
import { describeProvinceIncome, provinceIncomeDetail, RECRUIT, recruitmentYard } from "@/lib/engine/economy"
import { combinedEngagementOdds, engagementOdds, type EngagementPreview } from "@/lib/engine/turn"
import { provinceActionState, type QueuedOrder } from "@/lib/orders"
import { FACTION_LABEL, KIND_LABEL, TERRAIN_LABEL } from "@/lib/format"
import { OddsBar } from "@/components/odds-bar"
import { oddsDetailLine } from "@/lib/ui/odds-detail"
import type { GameState, Province, Purse, UnitKind } from "@/lib/types"

type ProvincePanelProps = {
  state: GameState
  province: Province | null
  budget: Purse
  onSelect: (id: string) => void
  onOrder: (from: string, to: string) => void
  onFortify: (provinceId: string) => void
  onRecruit: (provinceId: string, kind: UnitKind) => void
  onCancelRecruit: (buildId: string) => void
  queue?: QueuedOrder[]
  recruitDisabled?: boolean
}

export function ProvincePanel({
  state,
  province,
  budget,
  onSelect,
  onOrder,
  onFortify,
  onRecruit,
  onCancelRecruit,
  queue = [],
  recruitDisabled,
}: ProvincePanelProps) {
  if (!province) {
    return (
      <div className="p-4 text-sm text-muted-foreground">
        Select a province on the map. Legal moves and attacks highlight in blue and red.
      </div>
    )
  }

  const occupied = province.controller !== province.owner
  const friendly = province.controller === "central"
  const closed = ordersLocked(Boolean(state.result))
  const action = provinceActionState(state, province.id, queue, budget)
  const recruitReasons = [
    ...new Set(
      (Object.keys(RECRUIT) as UnitKind[])
        .map((kind) => action.recruit[kind].reason)
        .filter((reason): reason is string => !!reason),
    ),
  ]
  const everyRecruitDisabled = (Object.keys(RECRUIT) as UnitKind[]).every(
    (kind) => action.recruit[kind].disabled,
  )

  return (
    <ScrollArea className="h-full">
      <div className="flex flex-col gap-3 p-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-2xl leading-none">{province.name}</h2>
            <Badge variant="outline">{TERRAIN_LABEL[province.terrain]}</Badge>
            {province.depot && province.controller === province.depot && (
              <Badge>Depot</Badge>
            )}
            {objectiveDisplay(state.scenario, province.id) && (
              <Badge
                variant="outline"
                data-testid="objective-badge"
                data-counts-toward-score={
                  objectiveDisplay(state.scenario, province.id)?.countsTowardScore ? "true" : "false"
                }
              >
                {objectiveDisplay(state.scenario, province.id)?.label}
              </Badge>
            )}
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            Held by {FACTION_LABEL[province.controller]}. Homeland of{" "}
            {FACTION_LABEL[province.owner]}.
            {occupied ? " Occupation is feeding unrest." : ""}
          </p>
        </div>
        <Meter label="Supply" value={province.supply} tone={province.supply < 30 ? "bad" : "good"} />
        <Meter label="Unrest" value={province.unrest} tone={province.unrest > 60 ? "bad" : "warn"} />
        <p className="text-sm" data-testid="province-yield">
          {provinceYieldText(province)}
        </p>
        <p className="text-sm" data-testid="province-fortification">
          {fortDisplay(province).text}
          {province.supply < 30 && province.units.length > 0
            ? " · formations here cannot advance"
            : ""}
        </p>
        {friendly && !closed ? (
          <div className="flex flex-col gap-1">
            <Button
              type="button"
              variant="secondary"
              disabled={action.fortify.disabled}
              aria-disabled={action.fortify.disabled}
              data-testid="fortify"
              onClick={() => onFortify(province.id)}
            >
              {action.fortify.queued ? <Check aria-hidden /> : null}
              {action.fortify.queued ? `Fortify queued · ${province.name}` : `Fortify ${province.name}`}
            </Button>
            {action.fortify.queued ? (
              <p className="text-xs text-muted-foreground">Remove it in the Orders tab.</p>
            ) : action.fortify.reason ? (
              <p className="text-xs text-muted-foreground" data-testid="fortify-reason">
                {action.fortify.reason}
              </p>
            ) : null}
          </div>
        ) : null}
        {friendly && !closed && !recruitDisabled && recruitmentYard(province, "central") ? (
          <div data-testid="recruit-panel" className="flex flex-col gap-2">
            <h3 className="text-xs tracking-wide text-muted-foreground uppercase">Raise troops</h3>
            <p className="text-sm text-muted-foreground">
              Paid when the fortnight closes, after reinforcing damaged armies. You have {budget.mp} manpower and {budget.ip} industry to spend.
            </p>
            {(Object.keys(RECRUIT) as UnitKind[]).map((kind) => {
              const cost = RECRUIT[kind]
              const item = action.recruit[kind]
              return (
                <div key={kind} className="flex flex-col gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={item.disabled}
                    aria-disabled={item.disabled}
                    title={item.reason ?? undefined}
                    data-testid={`recruit-${kind}`}
                    onClick={() => onRecruit(province.id, kind)}
                  >
                    {cost.label} · {cost.mp} MP {cost.ip} IP · {cost.turns === 1 ? "1 fortnight" : "2 fortnights"}
                    {item.queued ? " · queued" : ""}
                  </Button>
                  {item.queued ? (
                    <p className="text-xs text-muted-foreground">Remove it in the Orders tab.</p>
                  ) : null}
                </div>
              )
            })}
            {everyRecruitDisabled ? (
              <p className="text-xs text-muted-foreground" data-testid="recruit-reason">
                {recruitReasons.join(" · ")}
              </p>
            ) : null}
            {state.queue
              .filter((job) => job.provinceId === province.id && job.faction === "central")
              .map((job) => (
                <div key={job.id} className="flex items-center justify-between gap-2 text-sm">
                  <span>
                    {job.name} · {job.remaining} fortnight{job.remaining === 1 ? "" : "s"}
                  </span>
                  <Button type="button" size="xs" variant="ghost" onClick={() => onCancelRecruit(job.id)}>
                    Cancel
                  </Button>
                </div>
              ))}
          </div>
        ) : null}
        <Separator />
        <div>
          <h3 className="text-xs tracking-wide text-muted-foreground uppercase">Formations</h3>
          {province.units.length === 0 && (
            <p className="mt-2 text-sm text-muted-foreground">No formations.</p>
          )}
          <ul className="mt-2 flex flex-col gap-2">
            {province.units.map((unit) => (
              <li key={unit.id} className="rounded-lg border border-border px-2.5 py-2" data-testid="formation-row">
                <p className="text-sm font-medium leading-snug">
                  {KIND_LABEL[unit.kind]}
                  <span className="font-normal"> · {unit.strength}</span>
                  <span className="font-normal text-muted-foreground"> · morale {unit.morale}</span>
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {unit.name}
                  <span className="sr-only">, {FACTION_LABEL[unit.faction]}</span>
                </p>
              </li>
            ))}
          </ul>
        </div>
        <Separator />
        <div>
          <h3 className="text-xs tracking-wide text-muted-foreground uppercase">Neighbors</h3>
          <ul className="mt-2 flex flex-col gap-1.5">
            {province.neighbors.map((id) => {
              const neighbor = state.provinces.find((item) => item.id === id)
              if (!neighbor) return null
              const attack =
                !closed && friendly && neighbor.controller !== "central"
                  ? previewNeighbor(state, province, neighbor.id, queue)
                  : null
              return (
                <li key={id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (!closed && friendly) onOrder(province.id, neighbor.id)
                      else onSelect(neighbor.id)
                    }}
                    className="flex w-full flex-col gap-1 rounded-lg border border-border px-2.5 py-2 text-left text-sm hover:bg-muted"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span>
                        {neighbor.name}
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                          {FACTION_LABEL[neighbor.controller]}
                          {neighbor.rail.includes(province.id) || province.rail.includes(neighbor.id)
                            ? " · rail"
                            : ""}
                          {attack ? ` · ${oddsDetailLine(attack)}` : ""}
                        </span>
                      </span>
                      <span className="text-xs text-primary">
                        {closed || !friendly
                          ? "Open"
                          : neighbor.controller === "central"
                            ? "Move"
                            : "Attack"}
                      </span>
                    </div>
                    {attack ? <OddsBar preview={attack} compact /> : null}
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
        <details className="text-sm text-muted-foreground">
          <summary className="cursor-pointer text-foreground">How a fortnight is decided</summary>
          <ul className="mt-2 list-disc space-y-1 pl-4">
            <li>Both sides lock their orders from the same map. Digging is resolved first. Marches and attacks are then resolved together.</li>
            <li>Move only across a shared border, and only into a friendly province. Two friendly columns may exchange provinces. They pass on the road.</li>
            <li>Supply under 30 cannot advance. Rails cost 1; roads cost the ground you enter. A province taken this fortnight does not feed or starve a battle already locked.</li>
            <li>Attacks are strength × morale × supply against defense × terrain × fort, then a d6. Odds shown here are against the garrison as it stands.</li>
            <li>
              Two or more neighbors attacking the same province in one fortnight fight as one battle, with a flanking bonus. If no friendly exit remains, the defender is surrounded.
            </li>
            <li>A formation that attacks out leaves a rear guard at half strength. Two attacks across the same border are a meeting engagement: both columns fall back. Two sides entering the same empty province bounce.</li>
            <li>The game master may ask for unrest or supply shifts of at most 20 per province, events included. Events land before the battles and never on Central Powers home soil.</li>
            <li>Depots feed only their own side, and only while that side holds them: Königsberg, Kraków and Lemberg; Warsaw and Volhynia (Rovno).</li>
          </ul>
        </details>
      </div>
    </ScrollArea>
  )
}

function previewNeighbor(
  state: GameState,
  province: Province,
  neighborId: string,
  queue: QueuedOrder[],
): EngagementPreview | null {
  const localIds = province.units.filter((unit) => unit.faction === "central").map((unit) => unit.id)
  const pending = queue.filter(
    (order) => order.kind === "attack" && order.to === neighborId && order.from !== province.id,
  )
  if (!pending.length) return engagementOdds(state, province.id, neighborId, localIds)
  return combinedEngagementOdds(state, neighborId, [
    { fromId: province.id, unitIds: localIds },
    ...pending.map((order) => ({ fromId: order.from, unitIds: order.unitIds })),
  ])
}

function provinceYieldText(province: Province): string {
  const line = describeProvinceIncome(provinceIncomeDetail(province))
  const prefix = `${province.name}: `
  return line.startsWith(prefix) ? line.slice(prefix.length) : line
}

function Meter({
  label,
  value,
  tone,
}: {
  label: string
  value: number
  tone: "good" | "warn" | "bad"
}) {
  const color =
    tone === "good" ? "bg-[#3d7a52]" : tone === "bad" ? "bg-[#a85b49]" : "bg-[#c6a15a]"
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs">
        <span>{label}</span>
        <span>{value}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div className={`h-full ${color}`} style={{ width: `${value}%` }} />
      </div>
    </div>
  )
}
