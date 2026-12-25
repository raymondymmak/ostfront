import { listedStrength } from "@/lib/engine/echelon"
import { outerRing } from "@/lib/map/shared-border"
import type { MapProvince } from "@/components/war-map"
import type { ProvinceGeometry } from "@/lib/data/geometry"
import type { QueuedOrder } from "@/lib/orders"

function polygonKey(polygon: ProvinceGeometry | null | undefined): string {
  const ring = outerRing(polygon)
  if (!ring || ring.length === 0) return ""
  const first = ring[0]!
  const mid = ring[Math.floor(ring.length / 2)]!
  const last = ring[ring.length - 1]!
  return `${ring.length}:${first[0]},${first[1]}:${mid[0]},${mid[1]}:${last[0]},${last[1]}`
}

/** Label GeoJSON changes when selection, name marks, or listed strength change. */
export function provinceLabelDataKey(
  provinces: MapProvince[],
  selectedId: string | null,
): string {
  return `${selectedId ?? ""}:${provinces
    .map((province) => {
      const strength = listedStrength(province.units)
      return `${province.id}:${province.name}:${province.vp ?? ""}:${province.depot ?? ""}:${strength}:${province.centroid[0]},${province.centroid[1]}`
    })
    .join("|")}`
}

/** Counter GeoJSON changes when a stack appears, vanishes, or changes strength/side. */
export function provinceCounterDataKey(provinces: MapProvince[]): string {
  return provinces
    .map((province) => {
      const strength = listedStrength(province.units)
      return `${province.id}:${strength}:${province.controller}:${province.centroid[0]},${province.centroid[1]}`
    })
    .join("|")
}

/** Order arrows change when the queue or the endpoint centroids change. */
export function orderDataKey(orders: QueuedOrder[], provinces: MapProvince[]): string {
  const centroids = new Map(provinces.map((province) => [province.id, province.centroid]))
  return orders
    .map((order) => {
      const from = centroids.get(order.from)
      const to = order.to ? centroids.get(order.to) : undefined
      return `${order.kind}:${order.from}:${order.to ?? ""}:${from?.[0] ?? ""},${from?.[1] ?? ""}:${to?.[0] ?? ""},${to?.[1] ?? ""}`
    })
    .join("|")
}

/** Rails change when control, rail links, polygons, or the selected province change. */
export function railDataKey(provinces: MapProvince[], selectedId: string | null): string {
  return `${selectedId ?? ""}:${provinces
    .map(
      (province) =>
        `${province.id}:${province.controller}:${province.rail.join(",")}:${province.neighbors.join(",")}:${province.centroid[0]},${province.centroid[1]}:${polygonKey(province.polygon)}`,
    )
    .join("|")}`
}
