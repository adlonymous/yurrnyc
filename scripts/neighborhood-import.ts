import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { Miniflare } from "miniflare"
import {
  inspectionCell,
  inInspectionBounds,
  validInspectionDate,
} from "../apps/api/src/inspection-grid.ts"
import {
  neighborhoodLayers,
  type NeighborhoodRecord,
  type NeighborhoodManifest,
} from "../apps/api/src/neighborhood-layers.ts"

/** Validate the entire layer before publishing its immutable neighborhood snapshot. */
export async function importNeighborhood(runtime: Miniflare, directory: string) {
  const db = await runtime.getD1Database("INSPECTIONS")
  const bucket = await runtime.getR2Bucket("SNAPSHOTS")
  const manifests = JSON.parse(readFileSync(join(directory, "manifest.json"), "utf8")) as Record<
    string,
    NeighborhoodManifest
  >
  const published: Record<string, string> = {}
  for (const [layer, manifest] of Object.entries(manifests)) {
    if (
      !neighborhoodLayers.some((key) => key === layer) ||
      !manifest.sources.length ||
      manifest.sources.some(
        (source) => !source.id || !source.attribution || !source.url.startsWith("https://"),
      ) ||
      ((manifest.fromInclusive !== undefined || manifest.toExclusive !== undefined) &&
        (!manifest.fromInclusive ||
          !manifest.toExclusive ||
          !validInspectionDate(manifest.fromInclusive) ||
          !validInspectionDate(manifest.toExclusive) ||
          manifest.toExclusive <= manifest.fromInclusive)) ||
      !Number.isFinite(Date.parse(manifest.retrievedAt)) ||
      !Array.isArray(manifest.limitations)
    )
      throw new Error(`Invalid neighborhood manifest: ${layer}`)
    const bytes = readFileSync(join(directory, `${layer}.ndjson`))
    if (createHash("sha256").update(bytes).digest("hex") !== manifest.sha256)
      throw new Error(`Neighborhood checksum mismatch: ${layer}`)
    const snapshot = createHash("sha256")
      .update(JSON.stringify({ layer, manifest, transform: 1 }))
      .digest("hex")
    const cells = new Map<string, string[]>(),
      ids = new Set<string>()
    for (const line of bytes.toString().trimEnd().split("\n")) {
      const item = JSON.parse(line) as NeighborhoodRecord
      const { latitude, longitude, source, sourceId, date } = item
      const id = JSON.stringify([source, sourceId])
      if (
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        !inInspectionBounds(latitude, longitude) ||
        !sourceId ||
        !manifest.sources.some((s) => s.id === source) ||
        ids.has(id) ||
        Object.keys(item).some(
          (field) =>
            !["title", "detail", "source", "sourceId", "date", "latitude", "longitude"].includes(
              field,
            ),
        ) ||
        typeof item.title !== "string" ||
        !item.title ||
        typeof item.detail !== "string" ||
        (date !== undefined && !validInspectionDate(date)) ||
        (manifest.fromInclusive &&
          (!date ||
            date < manifest.fromInclusive ||
            !manifest.toExclusive ||
            date >= manifest.toExclusive))
      )
        throw new Error(`Invalid neighborhood record: ${layer} ${id}`)
      ids.add(id)
      const key = inspectionCell(latitude, longitude)
      if (!cells.has(key)) cells.set(key, [])
      cells.get(key)!.push(line)
    }
    if (ids.size !== manifest.rows) throw new Error(`Neighborhood row count mismatch: ${layer}`)
    const statement = db.prepare("INSERT OR REPLACE INTO neighborhood_cells VALUES (?,?,?,?)")
    const batch = []
    for (const [key, rows] of cells) {
      for (let i = 0; i < rows.length; i += 200) {
        batch.push(statement.bind(snapshot, key, i, `[${rows.slice(i, i + 200).join(",")}]`))
        if (batch.length >= 40) await db.batch(batch.splice(0))
      }
    }
    if (batch.length) await db.batch(batch)
    await bucket.put(`neighborhood/${snapshot}/${layer}.ndjson`, bytes, { sha256: manifest.sha256 })
    await bucket.put(`neighborhood/${snapshot}/manifest.json`, JSON.stringify(manifest))
    await db
      .prepare("INSERT OR IGNORE INTO neighborhood_releases(layer,snapshot,manifest) VALUES(?,?,?)")
      .bind(layer, snapshot, JSON.stringify(manifest))
      .run()
    published[layer] = snapshot
  }
  return published
}
