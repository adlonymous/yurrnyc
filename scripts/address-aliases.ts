import { Readable } from "node:stream"
import { createGunzip } from "node:zlib"
import { parse } from "csv-parse"
import { nycBoroughs, parseNycAddress, type NycAddressPoint } from "../apps/api/src/nyc-address.ts"
import { inInspectionBounds } from "../apps/api/src/inspection-grid.ts"

type GeoCandidate = {
  name: string
  borough: string
  zip: string
  bin: string
  bbl: string
  version: string
  coordinates: [number, number]
}
type GeoResult = { address: string; candidates: GeoCandidate[] }
const validBuilding = (bin: string, bbl: string, borough: string) =>
  /^[1-5]\d{6}$/.test(bin) &&
  !bin.endsWith("000000") &&
  bin[0] === borough &&
  /^[1-5]\d{9}$/.test(bbl) &&
  bbl[0] === borough

/** GeoSearch rankings alone cannot prove building identity. Reject ambiguous exact matches. */
export function validateGeoSearch({ address, candidates }: GeoResult) {
  const query = parseNycAddress(address)
  if (!query) return
  const matches = candidates.filter((c) => {
    const candidate = parseNycAddress(`${c.name}, ${c.borough}`)
    return (
      candidate?.key === query.key &&
      candidate.suffix === query.suffix &&
      (!query.zip || query.zip === c.zip)
    )
  })
  const first = matches[0]
  if (
    !first ||
    !first.bin ||
    !first.version ||
    !validBuilding(first.bin, first.bbl, query.key[0]!) ||
    !/^\d{5}$/.test(first.zip) ||
    !matches.every((c) => c.bin === first.bin && c.bbl === first.bbl && c.zip === first.zip)
  )
    return
  const [longitude, latitude] = first.coordinates
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    !inInspectionBounds(latitude, longitude)
  )
    return
  return {
    ...first,
    address: `${first.name}, ${first.borough}`,
    key: query.key,
    location: { latitude, longitude },
  }
}

/** Input digests are part of the release. No live lookup during search or replay. */
export type AddressSupplements = { pad: Buffer; geosearch?: Buffer }
type Alias = {
  address: string
  bin: string
  zip: string
  bbl: string
  kind: NonNullable<NycAddressPoint["alias"]>["kind"]
}

/** Join only previously absent lookups. Keep an explicit veto for conflicting PAD rows. */
export async function* addressAliases(
  files: AddressSupplements,
  exact: Set<string>,
  locations: Map<string, NycAddressPoint["location"]>,
  footprints: Map<string, NycAddressPoint["footprints"]>,
) {
  const geo = new Map<string, NonNullable<ReturnType<typeof validateGeoSearch>>>()
  for (const row of (files.geosearch
    ? JSON.parse(files.geosearch.toString())
    : []) as GeoResult[]) {
    const match = validateGeoSearch(row)
    if (match && !exact.has(match.key)) {
      if (geo.has(match.key)) throw new Error("Duplicate GeoSearch lookup")
      geo.set(match.key, match)
    }
  }
  const aliases = new Map<string, Alias | null>()
  const records = Readable.from([files.pad])
    .pipe(createGunzip())
    .pipe(parse({ columns: true }))
  let count = 0
  for await (const row of records) {
    count++
    const { borough, number, street, bin, bbl, zip, kind } = row
    if (!["range", "single", "vanity"].includes(kind) || !nycBoroughs[Number(borough) - 1])
      throw new Error("Invalid PAD row")
    const address = `${number} ${street}, ${nycBoroughs[Number(borough) - 1]}`
    const parsed = parseNycAddress(address)
    if (!parsed || parsed.suffix || exact.has(parsed.key)) continue
    const key = parsed.key
    const previous = aliases.get(key)
    if (
      previous === null ||
      !validBuilding(bin, bbl, borough) ||
      !/^\d{5}$/.test(zip) ||
      (previous && (previous.bin !== bin || previous.bbl !== bbl || previous.zip !== zip))
    ) {
      aliases.set(key, null)
    } else aliases.set(key, { address, bin, bbl, zip, kind })
  }
  if (!count) throw new Error("Empty PAD release")
  for (const [key, match] of geo) {
    if (!aliases.has(key) && !parseNycAddress(match.address)?.suffix)
      aliases.set(key, { ...match, kind: "geosearch" })
  }
  let id = 0
  for (const [key, alias] of aliases) {
    if (!alias) continue
    const { address, bin, bbl, zip, kind } = alias
    const match = geo.get(key)
    // Condo lots can change between PAD releases. Preserve both lot claims;
    // the property resolver derives its own lot solely from footprints.
    if (
      match &&
      (match.bin !== bin || match.bbl.slice(0, 6) !== bbl.slice(0, 6) || match.zip !== zip)
    )
      continue
    const shapes = footprints.get(bin) ?? []
    const lotMatches = shapes.some((f) => f.baseBbl === bbl || f.mapPlutoBbl === bbl)
    if ((shapes.length || kind === "geosearch") && !lotMatches) continue
    const local = locations.get(bin)
    const location = local ?? match?.location
    if (!location) continue
    const point: NycAddressPoint = {
      addressPointId: `9900000000${++id}`,
      address,
      bin,
      zip,
      suffix: "",
      location,
      footprints: shapes,
      alias: {
        method: kind === "geosearch" || !local ? "geosearch" : "pad",
        kind,
        bbl,
        coordinateSource: local ? "same_bin" : "geosearch",
        ...(match && { geosearchVersion: match.version, geosearchBbl: match.bbl }),
      },
    }
    yield [key, point] as [string, NycAddressPoint]
  }
}
