import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { parse } from "csv-parse/sync"
import type { Miniflare } from "miniflare"
import {
  serviceRequestTypes,
  type ServiceRequestGroup,
  type ServiceRequest,
} from "../apps/api/src/service-requests.ts"
import {
  inspectionCell,
  inInspectionBounds,
  validInspectionDate,
} from "../apps/api/src/inspection-grid.ts"
import { serviceRequestSlices } from "./service-request-sources.ts"
import { hpdPeriod } from "./hpd-sources.ts"

type SourceFile = { file: string; rows: number; sha256: string; retrievedAt: string }
const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex")
const topics = new Map<string, ServiceRequest["topic"]>()
for (const { agency, types, topic } of serviceRequestTypes) {
  for (const type of types) topics.set(`${agency}:${type}`, topic)
}

/** Archive complete extracts and publish only after reconciling all IDs and cells. */
export async function importServiceRequests(runtime: Miniflare, directory: string) {
  const db = await runtime.getD1Database("INSPECTIONS")
  const bucket = await runtime.getR2Bucket("SNAPSHOTS")
  const files: SourceFile[] = JSON.parse(readFileSync(join(directory, "manifest.json"), "utf8"))
  const slices = serviceRequestSlices()
  if (files.length !== slices.length) throw new Error("311 source manifest incomplete")
  const metadata = {
    dataset: "erm2-nwe9",
    hpdDataset: "ygpa-z7cr",
    transformVersion: 1,
    timezone: "America/New_York",
    ...hpdPeriod,
    files,
  }
  const snapshotId = digest(JSON.stringify(metadata))
  if (
    await db
      .prepare("SELECT snapshot FROM service_request_releases WHERE snapshot=?")
      .bind(snapshotId)
      .first()
  )
    return snapshotId
  const hpdKeys = new Set<string>(),
    seen = new Set<string>()
  const stats = {
    hpdKeys: 0,
    selected: 0,
    excludedHpd: 0,
    excludedLocation: 0,
    indexed: 0,
    parts: 0,
  }
  const insert = db.prepare("INSERT OR IGNORE INTO service_request_cells VALUES (?,?,?,?)")
  for (const [i, slice] of slices.entries()) {
    const file = files[i]!
    const bytes = readFileSync(join(directory, slice.file))
    if (
      file.file !== slice.file ||
      digest(bytes) !== file.sha256 ||
      !Number.isFinite(Date.parse(file.retrievedAt))
    )
      throw new Error(`311 source mismatch: ${slice.file}`)
    const rows: string[][] = parse(bytes)
    if (rows.shift()?.join(",") !== slice.fields || rows.length !== file.rows || !rows.length)
      throw new Error(`311 schema or count mismatch: ${slice.file}`)
    await bucket.put(`service-requests/${snapshotId}/${slice.file}`, bytes, { sha256: file.sha256 })
    if (slice.dataset === "ygpa-z7cr") {
      for (const [id] of rows) {
        if (!id?.trim()) throw new Error("HPD cross-reference missing key")
        hpdKeys.add(id)
      }
      stats.hpdKeys = hpdKeys.size
      continue
    }
    const cells = new Map<string, Map<string, ServiceRequestGroup>>()
    for (const [sourceId, createdAt, agency, complaintType, status, lat, lon] of rows) {
      const topic = topics.get(`${agency}:${complaintType}`)
      if (
        !sourceId ||
        !/^\d+$/.test(sourceId) ||
        seen.has(sourceId) ||
        !agency ||
        !complaintType ||
        !topic ||
        !status ||
        !createdAt ||
        !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?$/.test(createdAt) ||
        !validInspectionDate(createdAt.slice(0, 10)) ||
        createdAt < slice.start ||
        createdAt >= slice.end
      )
        throw new Error(`311 invalid or duplicate request: ${sourceId}`)
      seen.add(sourceId)
      stats.selected++
      if (hpdKeys.has(sourceId)) {
        stats.excludedHpd++
        continue
      }
      const latitude = Number(lat),
        longitude = Number(lon)
      if (!inInspectionBounds(latitude, longitude)) {
        stats.excludedLocation++
        continue
      }
      const cell = inspectionCell(latitude, longitude),
        position = `${latitude}:${longitude}`
      if (!cells.has(cell)) cells.set(cell, new Map())
      const groups = cells.get(cell)!
      if (!groups.has(position)) groups.set(position, [latitude, longitude, []])
      groups.get(position)![2].push({ sourceId, createdAt, agency, complaintType, status, topic })
      stats.indexed++
    }
    const batch: ReturnType<typeof insert.bind>[] = []
    for (const [cell, groups] of cells) {
      // A single coordinate can exceed D1's row limit. Preserve event order across parts.
      let part: ServiceRequestGroup[] = []
      let size = 0
      const flush = async () => {
        const payload = JSON.stringify(part)
        if (Buffer.byteLength(payload) > 1900000)
          throw new Error(`311 cell part exceeds storage budget: ${cell}`)
        batch.push(insert.bind(snapshotId, cell, stats.parts++, payload))
        if (batch.length === 25) await db.batch(batch.splice(0))
        part = []
        size = 0
      }
      for (const [latitude, longitude, events] of groups.values()) {
        for (let index = 0; index < events.length;) {
          const chunk = events.slice(index, index + 3000 - size)
          part.push([latitude, longitude, chunk])
          index += chunk.length
          size += chunk.length
          if (size === 3000) await flush()
        }
      }
      if (size) await flush()
    }
    if (batch.length) await db.batch(batch)
  }
  if (
    !stats.indexed ||
    stats.selected !== stats.indexed + stats.excludedHpd + stats.excludedLocation
  )
    throw new Error("311 release reconciliation failed")
  const manifest = JSON.stringify({ ...metadata, snapshotId, stats })
  const result = await db
    .prepare(
      "INSERT INTO service_request_releases(snapshot,manifest) SELECT ?,? WHERE (SELECT count(*) FROM service_request_cells WHERE snapshot=?)=?",
    )
    .bind(snapshotId, manifest, snapshotId, stats.parts)
    .run()
  if (result.meta.changes !== 1) throw new Error("311 publication incomplete")
  return snapshotId
}
