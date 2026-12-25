import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { parse } from "csv-parse/sync"
import type { Miniflare } from "miniflare"
import type { HpdEvent } from "../apps/api/src/hpd-events.ts"
import templates from "../apps/api/src/hpd-status-templates-v4.json" with { type: "json" }
import { validInspectionDate } from "../apps/api/src/inspection-grid.ts"
import { hpdPeriod, hpdSlices } from "./hpd-sources.ts"

const digest = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex")
type FileInfo = { file: string; sha256: string; rows: number; retrievedAt: string }
const validBin = (bin: string) => /^[1-5]\d{6}$/.test(bin) && !bin.endsWith("000000")

/** Publish only after every quarter passes count, agency ID and checksum checks. */
export async function importHpdHistory(runtime: Miniflare, directory: string) {
  const db = await runtime.getD1Database("INSPECTIONS")
  const bucket = await runtime.getR2Bucket("SNAPSHOTS")
  const files: FileInfo[] = JSON.parse(readFileSync(join(directory, "manifest.json"), "utf8"))
  const years = (files.length - 1) / 8
  if (![1, 3, 4, 5].includes(years)) throw new Error("HPD source manifest incomplete")
  const firstProblem = files[1]!
  if (firstProblem.file !== hpdSlices(years)[1]!.file)
    throw new Error("HPD source manifest out of order")
  const outcomes =
    years > 1 &&
    readFileSync(join(directory, firstProblem.file))
      .subarray(0, 512)
      .toString()
      .split("\n")[0]!
      .includes("status_description")
  const slices = hpdSlices(years, outcomes)
  const transformVersion = years === 1 ? 2 : outcomes ? 4 : 3
  const templateIds = new Map(templates.map(({ description }, index) => [description, index]))
  const snapshotId = digest(JSON.stringify({ transformVersion, files }))
  if (
    await db.prepare("SELECT snapshot FROM hpd_releases WHERE snapshot=?").bind(snapshotId).first()
  )
    return snapshotId
  const register = new Map<string, string>()
  const ids = new Set<string>()
  const conflicts = new Map<string, number>()
  const stats = { registered: 0, problems: 0, violations: 0, unlinked: 0, conflicting: 0, parts: 0 }
  const insertBuilding = db.prepare(
    `INSERT OR IGNORE INTO hpd_buildings SELECT ?,json_extract(value,'$[1]'),json_extract(value,'$[0]'),json_extract(value,'$[2]') FROM json_each(?)`,
  )
  const insertPart = db.prepare(
    `INSERT OR IGNORE INTO hpd_history SELECT ?,json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]') FROM json_each(?)`,
  )
  for (const [i, slice] of slices.entries()) {
    const file = files[i]!
    const bytes = readFileSync(join(directory, slice.file))
    if (
      file.file !== slice.file ||
      digest(bytes) !== file.sha256 ||
      !Number.isFinite(Date.parse(file.retrievedAt))
    )
      throw new Error(`HPD source mismatch: ${slice.file}`)
    const rows: string[][] = parse(bytes)
    if (rows.shift()?.join(",") !== slice.fields || rows.length !== file.rows || rows.length === 0)
      throw new Error(`HPD schema or count mismatch: ${file.file}`)
    if (outcomes && slice.date === "received_date") {
      for (const row of rows) {
        if (row[12] && !templateIds.has(row[12]))
          throw new Error(`Unreviewed HPD status template in ${file.file}`)
        if (row[11] && !validInspectionDate(row[11].slice(0, 10)))
          throw new Error(`Invalid HPD problem status date in ${file.file}`)
      }
    }
    await bucket.put(`hpd/${snapshotId}/${file.file}`, bytes, { sha256: file.sha256 })
    if (!slice.date) {
      const buildings = []
      for (const [id, bin, status] of rows) {
        if (!id || !status || register.has(id))
          throw new Error("HPD building ID invalid or duplicated")
        register.set(id, bin ?? "")
        if (bin && validBin(bin)) buildings.push([id, bin, status])
      }
      for (let j = 0; j < buildings.length; j += 1000)
        await insertBuilding.bind(snapshotId, JSON.stringify(buildings.slice(j, j + 1000))).run()
      stats.registered = buildings.length
      continue
    }
    const grouped = new Map<string, HpdEvent[]>()
    const isProblem = slice.dataset === "ygpa-z7cr"
    for (const row of rows) {
      // csv-parse enforces the exact header width checked above.
      const sourceId = row[0]!,
        building = row[isProblem ? 2 : 1]!,
        bin = row[isProblem ? 3 : 2]!,
        date = row[isProblem ? 4 : 3]!
      const key = `${slice.dataset}:${sourceId}`
      if (
        !sourceId ||
        !building ||
        ids.has(key) ||
        !validInspectionDate(date.slice(0, 10)) ||
        date < slice.start ||
        date >= slice.end
      )
        throw new Error(`HPD event invalid or duplicated: ${key}`)
      ids.add(key)
      const registered = register.get(building)
      if (!registered || !validBin(registered)) {
        stats.unlinked++
        continue
      }
      if (bin && bin !== registered) {
        stats.conflicting++
        conflicts.set(building, (conflicts.get(building) ?? 0) + 1)
        continue
      }
      let event: HpdEvent
      if (isProblem) {
        const complaintId = row[1]!,
          flag = row[8]!
        if (!complaintId || !["Y", "N"].includes(flag))
          throw new Error("HPD complaint or duplicate flag invalid")
        event = {
          kind: "problem",
          date,
          sourceId,
          bin,
          complaintId,
          major: row[5]!,
          minor: row[6]!,
          code: row[7]!,
          duplicate: flag === "Y",
          problemStatus: row[9]!,
          complaintStatus: row[10]!,
          ...(outcomes && {
            problemStatusDate: row[11] || null,
            statusTemplate: templateIds.get(row[12]!) ?? null,
          }),
        }
        stats.problems++
      } else {
        const violationStatus = row[6]
        if (violationStatus !== "Open" && violationStatus !== "Close")
          throw new Error("HPD violation status unknown")
        event = {
          kind: "violation",
          date,
          sourceId,
          bin,
          violationClass: row[4]!,
          orderNumber: row[5]!,
          violationStatus,
          currentStatus: row[7]!,
          statusDate: row[8]!,
          ...(transformVersion >= 3 && {
            originalCorrectByDate: row[9] || null,
            newCorrectByDate: row[10] || null,
            originalCertifyByDate: row[11] || null,
            newCertifyByDate: row[12] || null,
            certifiedDate: row[13] || null,
          }),
        }
        stats.violations++
      }
      if (!grouped.has(building)) grouped.set(building, [])
      grouped.get(building)!.push(event)
    }
    const batch: [string, number, HpdEvent[]][] = []
    let size = 0
    async function flush() {
      await insertPart.bind(snapshotId, JSON.stringify(batch)).run()
      batch.length = 0
      size = 0
    }
    for (const [building, events] of grouped) {
      for (let j = 0; j < events.length; j += 500) {
        const chunk = events.slice(j, j + 500)
        batch.push([building, stats.parts++, chunk])
        size += chunk.length
        if (size >= 1500) await flush()
      }
    }
    if (batch.length) await flush()
  }
  if (!stats.registered || !stats.problems || !stats.violations)
    throw new Error("HPD release missing linked records")
  const exclusions = [...conflicts]
  for (let i = 0; i < exclusions.length; i += 1000) {
    await db
      .prepare(
        "INSERT OR IGNORE INTO hpd_conflicts SELECT ?,json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?)",
      )
      .bind(snapshotId, JSON.stringify(exclusions.slice(i, i + 1000)))
      .run()
  }
  const manifest = JSON.stringify({
    snapshotId,
    fromInclusive: slices[1]!.start,
    toExclusive: hpdPeriod.toExclusive,
    timezone: "America/New_York",
    transformVersion,
    files,
    stats,
  })
  const result = await db
    .prepare(`INSERT INTO hpd_releases(snapshot,manifest) SELECT ?,?
    WHERE (SELECT count(*) FROM hpd_buildings WHERE snapshot=?)=?
    AND (SELECT count(*) FROM hpd_history WHERE snapshot=?)=?
    AND (SELECT count(*) FROM hpd_conflicts WHERE snapshot=?)=?`)
    .bind(
      snapshotId,
      manifest,
      snapshotId,
      stats.registered,
      snapshotId,
      stats.parts,
      snapshotId,
      conflicts.size,
    )
    .run()
  if (result.meta.changes !== 1) throw new Error("HPD publication incomplete")
  console.log(stats)
  return snapshotId
}
