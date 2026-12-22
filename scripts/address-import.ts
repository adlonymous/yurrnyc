import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { parse } from "csv-parse/sync"
import type { Miniflare } from "miniflare"
import {
  addressLookupKey,
  nycBoroughs,
  parseNycAddress,
  type NycAddressPoint,
} from "../apps/api/src/nyc-address.ts"
import { inInspectionBounds } from "../apps/api/src/inspection-grid.ts"

const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest("hex")
const validBin = (bin: string) => /^[1-5]\d{6}$/.test(bin) && !bin.endsWith("000000")
const parcel = (bbl: string, bin: string) =>
  /^[1-5]\d{9}$/.test(bbl) && bbl[0] === bin[0] ? bbl : null

/** Join only exact building identifiers; publish both source hashes as one address version. */
export async function publishAddresses(
  runtime: Miniflare,
  addresses: Buffer,
  buildings: Buffer,
  retrievedAt: string,
  expected: { points: number; footprints: number },
) {
  const db = await runtime.getD1Database("INSPECTIONS")
  const bucket = await runtime.getR2Bucket("SNAPSHOTS")
  const metadata = {
    transformVersion: 2,
    points: { dataset: "uf93-f8nk", sha256: sha256(addresses) },
    footprints: { dataset: "5zhs-2jue", sha256: sha256(buildings) },
  }
  const version = sha256(JSON.stringify(metadata))
  if (
    await db.prepare("SELECT version FROM address_releases WHERE version=?").bind(version).first()
  )
    return version
  const footprints = new Map<string, NycAddressPoint["footprints"]>()
  const buildingsRows: string[][] = parse(buildings)
  if (
    buildingsRows.shift()?.join(",") !== "bin,doitt_id,base_bbl,mappluto_bbl" ||
    buildingsRows.length !== expected.footprints
  )
    throw new Error("Footprint extract mismatch")
  for (const [bin, id, base, map] of buildingsRows) {
    if (!bin || !id || !validBin(bin)) continue
    if (!footprints.has(bin)) footprints.set(bin, [])
    footprints.get(bin)!.push({
      footprintId: id,
      baseBbl: parcel(base ?? "", bin),
      mapPlutoBbl: parcel(map ?? "", bin),
    })
  }
  buildingsRows.length = 0
  const rows: string[][] = parse(addresses)
  if (
    rows.shift()?.join(",") !==
      "addresspointid,boroughcode,house_number,house_number_suffix,full_street_name,zipcode,bin,the_geom" ||
    rows.length !== expected.points
  )
    throw new Error("AddressPoint extract mismatch")
  await bucket.put(`addresses/${version}/points.csv`, addresses, { sha256: metadata.points.sha256 })
  await bucket.put(`addresses/${version}/footprints.csv`, buildings, {
    sha256: metadata.footprints.sha256,
  })
  const insert = db.prepare(`INSERT OR IGNORE INTO address_points(version,lookup,point_id,payload)
    SELECT ?,json_extract(value,'$[0]'),json_extract(value,'$[1].addressPointId'),json_extract(value,'$[1]') FROM json_each(?)`)
  let indexed = 0
  const batch: [string, NycAddressPoint][] = []
  const flush = async () => {
    await insert.bind(version, JSON.stringify(batch)).run()
    indexed += batch.length
    batch.length = 0
  }
  // Quarantine every occurrence, including the first: 5217738 has conflicting BINs.
  const seen = new Set<string>()
  const duplicateIds = new Set<string>()
  for (const [id] of rows) {
    if (!id) continue
    if (seen.has(id)) duplicateIds.add(id)
    seen.add(id)
  }
  seen.clear()
  for (const [id, borough, number, suffix, street, zip, bin, geom] of rows) {
    const point = geom?.match(/^POINT \((-?[\d.]+) ([\d.]+)\)$/)
    const latitude = Number(point?.[2]),
      longitude = Number(point?.[1])
    if (
      !id ||
      duplicateIds.has(id) ||
      !/^\d+$/.test(id) ||
      !borough ||
      !street ||
      !number ||
      suffix === undefined ||
      !inInspectionBounds(latitude, longitude)
    )
      continue
    const address = `${number}${suffix.includes("/") ? " " : ""}${suffix} ${street}, ${nycBoroughs[Number(borough) - 1]}`
    const key = addressLookupKey(borough, number, street)
    const parsed = parseNycAddress(address)
    if (parsed?.key !== key || parsed.suffix !== suffix) continue
    const building = bin && validBin(bin) && bin[0] === borough ? bin : ""
    batch.push([
      key,
      {
        addressPointId: id,
        address,
        suffix,
        zip: zip ?? "",
        bin: building,
        location: { latitude, longitude },
        footprints: footprints.get(building) ?? [],
      },
    ])
    if (batch.length === 1000) await flush()
  }
  if (batch.length) await flush()
  if (!indexed || indexed < expected.points * 0.9)
    throw new Error("Address coverage below publication threshold")
  const manifest = {
    ...metadata,
    retrievedAt,
    indexed,
    excluded: rows.length - indexed,
    duplicateIds: [...duplicateIds],
  }
  await db
    .prepare(
      "INSERT OR IGNORE INTO address_releases(version,manifest) SELECT ?,? WHERE (SELECT count(*) FROM address_points WHERE version=?)=?",
    )
    .bind(version, JSON.stringify(manifest), version, indexed)
    .run()
  if (
    !(await db
      .prepare("SELECT version FROM address_releases WHERE version=?")
      .bind(version)
      .first())
  )
    throw new Error("Address publication incomplete")
  console.log({ indexed, excluded: rows.length - indexed })
  return version
}

/** Load a complete local AddressPoint and Building Footprints download. */
export function importNycAddresses(runtime: Miniflare, directory: string) {
  const counts = join(directory, "counts.json")
  const expected = existsSync(counts)
    ? JSON.parse(readFileSync(counts, "utf8"))
    : { points: 967871, footprints: 1082840 }
  if (
    !Number.isSafeInteger(expected.points) ||
    !Number.isSafeInteger(expected.footprints) ||
    expected.points < 900000 ||
    expected.footprints < 1000000
  )
    throw new Error("Invalid address source counts")
  return publishAddresses(
    runtime,
    readFileSync(join(directory, "uf93-f8nk.csv")),
    readFileSync(join(directory, "5zhs-2jue.csv")),
    readFileSync(join(directory, "retrieved.txt"), "utf8"),
    expected,
  )
}
