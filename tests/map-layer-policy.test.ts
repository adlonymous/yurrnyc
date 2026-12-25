import { readFileSync } from "node:fs"
import { expect, it } from "vitest"
import { mapLayerPolicy } from "../apps/api/src/map-layer-policy"
import { mapLayers } from "../apps/api/src/map-layers"

it("documents a measurement for every selectable map layer exactly once", () => {
  const spec = readFileSync(new URL("../docs/map-layer-policy.md", import.meta.url), "utf8")
  const rows = [...spec.matchAll(/^\| [^|]+ `(\w+)` +\|/gm)].map((match) => match[1])
  expect(rows.sort()).toEqual(Object.keys(mapLayers).sort())
})

it("limits continuous blending to area reports and keeps HPD filings on footprints", () => {
  const area = Object.entries(mapLayerPolicy)
    .filter(([, policy]) => policy.geometry === "area")
    .map(([id]) => id)
  expect(area.sort()).toEqual(["illegal_parking", "incidents", "noise", "sanitation"])
  expect(mapLayerPolicy.complaints.geometry).toBe("footprint")
  expect(mapLayerPolicy.violations.geometry).toBe("footprint")
})
