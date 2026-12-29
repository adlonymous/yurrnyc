import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { Miniflare } from "miniflare"
import { z } from "zod"
import type { PropertyLot, PropertyRegistration } from "../apps/api/src/properties.ts"
import { propertyOrganization, propertySlices } from "./download-properties.ts"

const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex")
const manifestSchema = z
  .array(
    z.strictObject({
      file: z.string(),
      dataset: z.string(),
      rows: z.int().positive(),
      sourceRows: z.int().positive(),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      updatedAt: z.iso.datetime(),
      retrievedAt: z.iso.datetime(),
    }),
  )
  .length(propertySlices.length)
const numberOrNull = (value: string) => (value === "" ? null : Number(value))
const date = /^(?:\d{4}-\d\d-\d\dT00:00:00\.000)?$/
const id = /^\d+$/
const plutoFields = [
  /^[1-5]\d{9}(?:\.0+)?$/,
  /^\d{0,4}$/,
  /^\d{0,8}$/,
  /^\d{0,8}$/,
  /^\d{0,8}$/,
  /^[A-Z0-9]{0,2}$/,
  /^[A-Z]?$/,
  /^\d{2}v\d+(?:\.\d+)?$/,
]
const registrationFields = [id, id, /^\d*$/, /^[1-5]$/, /^\d*$/, /^\d*$/, date, date]

/** Validate projected extracts, archive them in R2 and publish D1 indexes last. */
export async function importProperties(runtime: Miniflare, dir: string) {
  const files = manifestSchema.parse(JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")))
  const transformVersion = 1
  const snapshotId = digest(JSON.stringify({ transformVersion, files }))
  const db = await runtime.getD1Database("INSPECTIONS")
  const bucket = await runtime.getR2Bucket("SNAPSHOTS")
  if (
    await db
      .prepare("SELECT snapshot FROM property_releases WHERE snapshot=?")
      .bind(snapshotId)
      .first()
  )
    return snapshotId
  const lots = db.prepare(
    `INSERT OR IGNORE INTO property_lots SELECT ?,json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?)`,
  )
  const buildings = db.prepare(
    `INSERT OR IGNORE INTO property_registrations SELECT ?,json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?)`,
  )
  const byBin = new Map<string, PropertyRegistration[]>()
  const byId = new Map<string, PropertyRegistration>()
  const stats = { lots: 0, bins: 0, unlinked: 0, sharedIds: 0, organizations: 0 }
  let plutoVersion = ""
  for (const [index, slice] of propertySlices.entries()) {
    const file = files[index]!
    const bytes = readFileSync(join(dir, slice.file))
    const pluto = slice.dataset === "64uk-42ks"
    const contacts = slice.dataset === "feu5-w2e2"
    if (
      file.file !== slice.file ||
      file.dataset !== slice.dataset ||
      file.sha256 !== digest(bytes) ||
      (contacts ? file.rows > file.sourceRows : file.rows !== file.sourceRows) ||
      (pluto && file.updatedAt !== files[0]!.updatedAt)
    )
      throw new Error(`Property manifest mismatch: ${slice.file}`)
    const lines = bytes.toString().split("\n")
    if (lines.pop() !== "" || lines.length !== file.rows)
      throw new Error(`Property row count mismatch: ${file.file}`)
    const fields = pluto
      ? plutoFields
      : contacts
        ? [id, /^(Agent|CorporateOwner)$/]
        : registrationFields
    const batch: [string, PropertyLot][] = []
    for (const line of lines) {
      const row: string[] = JSON.parse(line)
      if (
        !Array.isArray(row) ||
        row.length !== fields.length + Number(pluto || contacts) ||
        row.some(
          (v, i) =>
            typeof v !== "string" ||
            (fields[i] ? !fields[i].test(v) : propertyOrganization(v) !== v),
        )
      )
        throw new Error(`Invalid property row: ${file.file}`)
      if (pluto) {
        const bbl = row[0]!.split(".")[0]!
        plutoVersion ||= row[7]!
        if (bbl[0] !== String(index + 1) || row[7] !== plutoVersion)
          throw new Error("PLUTO borough or release mismatch")
        const year = Number(row[1])
        batch.push([
          bbl,
          {
            yearBuilt: year >= 1600 && year <= Number(file.updatedAt.slice(0, 4)) ? year : null,
            residentialUnits: numberOrNull(row[2]!),
            totalUnits: numberOrNull(row[3]!),
            buildings: numberOrNull(row[4]!),
            buildingClass: row[5] || null,
            ownerType: row[6] || null,
            ownerOrganization: row[8] || null,
          },
        ])
        stats.lots++
        if (batch.length === 1000) {
          await lots.bind(snapshotId, JSON.stringify(batch)).run()
          batch.length = 0
        }
      } else if (contacts) {
        const registration = byId.get(row[0]!)
        if (!registration || registration.sharedId || !row[2]) continue
        const labels = row[1] === "Agent" ? registration.agents : registration.corporateOwners
        if (!labels.includes(row[2])) {
          labels.push(row[2])
          stats.organizations++
        }
      } else {
        const registrationId = row[0]!,
          bin = row[2]!,
          borough = row[3]!,
          block = row[4]!,
          lot = row[5]!
        const existing = byId.get(registrationId)
        if (existing) {
          if (!existing.sharedId) stats.sharedIds++
          existing.sharedId = true
        }
        const registration: PropertyRegistration = {
          registrationId,
          buildingId: row[1]!,
          sharedId: !!existing,
          bbl:
            Number(block) > 0 && block.length <= 5 && Number(lot) > 0 && lot.length <= 4
              ? borough + block.padStart(5, "0") + lot.padStart(4, "0")
              : null,
          registered: row[6]?.slice(0, 10) || null,
          ends: row[7]?.slice(0, 10) || null,
          agents: [],
          corporateOwners: [],
        }
        byId.set(registrationId, registration)
        if (!/^[1-5]\d{6}$/.test(bin) || bin[0] !== borough || bin.endsWith("000000")) {
          stats.unlinked++
          continue
        }
        if (!byBin.has(bin)) byBin.set(bin, [])
        byBin.get(bin)!.push(registration)
      }
    }
    if (batch.length) await lots.bind(snapshotId, JSON.stringify(batch)).run()
    await bucket.put(`properties/${snapshotId}/${file.file}`, bytes, { sha256: file.sha256 })
  }
  stats.bins = byBin.size
  if (!stats.bins || !stats.organizations) throw new Error("Property registration coverage missing")
  const entries = [...byBin]
  for (let i = 0; i < entries.length; i += 1000)
    await buildings.bind(snapshotId, JSON.stringify(entries.slice(i, i + 1000))).run()
  const manifest = JSON.stringify({ snapshotId, transformVersion, plutoVersion, files, stats })
  await bucket.put(`properties/${snapshotId}/manifest.json`, manifest)
  const result = await db
    .prepare(`INSERT INTO property_releases(snapshot,manifest) SELECT ?,?
    WHERE (SELECT count(*) FROM property_lots WHERE snapshot=?)=?
    AND (SELECT count(*) FROM property_registrations WHERE snapshot=?)=?`)
    .bind(snapshotId, manifest, snapshotId, stats.lots, snapshotId, stats.bins)
    .run()
  if (result.meta.changes !== 1) throw new Error("Property publication incomplete")
  console.log(stats)
  return snapshotId
}
