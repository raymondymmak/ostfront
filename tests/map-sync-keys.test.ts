import { describe, expect, it } from "vitest"
import { CATALOG_BY_ID } from "@/lib/data/catalog"
import { createInitialState } from "@/lib/data/scenario"
import { railFeatureCollection, type RailEnd } from "@/lib/map/rail-lines"
import {
  orderDataKey,
  provinceCounterDataKey,
  provinceLabelDataKey,
  railDataKey,
} from "@/lib/map/sync-keys"
import type { MapProvince } from "@/components/war-map"
import type { QueuedOrder } from "@/lib/orders"
import type { Faction } from "@/lib/types"

function mapProvinces(): MapProvince[] {
  return createInitialState().provinces.map((province) => {
    const catalog = CATALOG_BY_ID[province.id]!
    return { ...province, polygon: catalog.polygon, centroid: catalog.centroid }
  })
}

describe("map sync keys", () => {
  it("keeps label, counter, order, and rail keys stable when nothing drawn changed", () => {
    const provinces = mapProvinces()
    const orders: QueuedOrder[] = []
    expect(provinceLabelDataKey(provinces, "krakow")).toBe(provinceLabelDataKey(provinces, "krakow"))
    expect(provinceCounterDataKey(provinces)).toBe(provinceCounterDataKey(provinces))
    expect(orderDataKey(orders, provinces)).toBe(orderDataKey(orders, provinces))
    expect(railDataKey(provinces, "krakow")).toBe(railDataKey(provinces, "krakow"))
  })

  it("changes the label and rail keys when the selected province changes", () => {
    const provinces = mapProvinces()
    expect(provinceLabelDataKey(provinces, "krakow")).not.toBe(provinceLabelDataKey(provinces, "kielce"))
    expect(railDataKey(provinces, "krakow")).not.toBe(railDataKey(provinces, "kielce"))
    expect(provinceCounterDataKey(provinces)).toBe(provinceCounterDataKey(provinces))
  })

  it("changes counter and label keys when listed strength changes", () => {
    const provinces = mapProvinces()
    const next = provinces.map((province) =>
      province.id === "krakow"
        ? {
            ...province,
            units: province.units.map((unit, index) =>
              index === 0 ? { ...unit, strength: Math.max(0, unit.strength - 7) } : unit,
            ),
          }
        : province,
    )
    expect(provinceLabelDataKey(next, null)).not.toBe(provinceLabelDataKey(provinces, null))
    expect(provinceCounterDataKey(next)).not.toBe(provinceCounterDataKey(provinces))
  })

  it("changes the order key when a march is queued", () => {
    const provinces = mapProvinces()
    const queued: QueuedOrder[] = [
      { id: "o1", kind: "move", from: "krakow", to: "tarnow", unitIds: ["x"] },
    ]
    expect(orderDataKey(queued, provinces)).not.toBe(orderDataKey([], provinces))
  })

  it("changes the rail key when a province controller flips", () => {
    const provinces = mapProvinces()
    const next = provinces.map((province) =>
      province.id === "kielce"
        ? {
            ...province,
            controller: (province.controller === "central" ? "russia" : "central") as Faction,
          }
        : province,
    )
    expect(railDataKey(next, null)).not.toBe(railDataKey(provinces, null))
  })

  it("changes the rail key when a polygon used for routing moves", () => {
    const provinces = mapProvinces()
    const krakow = provinces.find((province) => province.id === "krakow")!
    const polygon = krakow.polygon
    if (polygon.type !== "Polygon") throw new Error("expected Kraków polygon")
    const shifted = {
      ...krakow,
      polygon: {
        type: "Polygon" as const,
        coordinates: polygon.coordinates.map((ring) =>
          ring.map(([lon, lat]) => [lon + 0.01, lat] as [number, number]),
        ),
      },
    }
    const next = provinces.map((province) => (province.id === "krakow" ? shifted : province))
    expect(railDataKey(next, null)).not.toBe(railDataKey(provinces, null))
    const ends = (list: MapProvince[]): RailEnd[] =>
      list.map((province) => ({
        id: province.id,
        neighbors: province.neighbors,
        rail: province.rail,
        controller: province.controller,
        anchor: province.centroid,
        polygon: province.polygon,
      }))
    expect(JSON.stringify(railFeatureCollection(ends(next)))).not.toBe(
      JSON.stringify(railFeatureCollection(ends(provinces))),
    )
  })
})
