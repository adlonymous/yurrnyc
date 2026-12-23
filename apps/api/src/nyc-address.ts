/** NYC borough codes follow AddressPoint, BIN and BBL conventions. */
export const nycBoroughs = ["MANHATTAN", "BRONX", "BROOKLYN", "QUEENS", "STATEN ISLAND"]

/** Footprint parcel references can disagree, especially for condos. */
export type NycAddressPoint = {
  alias?: {
    method: "pad" | "geosearch"
    bbl: string
    kind: "range" | "single" | "vanity" | "geosearch"
    coordinateSource: "same_bin" | "geosearch"
    geosearchVersion?: string
    geosearchBbl?: string
  }
  addressPointId: string
  address: string
  suffix: string
  zip: string
  bin: string
  footprints: { footprintId: string; baseBbl: string | null; mapPlutoBbl: string | null }[]
  location: { latitude: number; longitude: number }
}

const streetTypes = new Map(
  Object.entries({
    STREET: "ST",
    AVENUE: "AVE",
    ROAD: "RD",
    DRIVE: "DR",
    BOULEVARD: "BLVD",
    LANE: "LN",
    PLACE: "PL",
    COURT: "CT",
    PARKWAY: "PKWY",
    TERRACE: "TER",
    HIGHWAY: "HWY",
  }),
)

/** Keep incomplete street types searchable while the user types past the abbreviation. */
export function streetSearchPrefix(street: string) {
  if (/^GRAND CONC(?:O|OU|OUR|OURS)$/.test(street)) return "GRAND CONC"
  return street.replace(/ ([A-Z]+)\.?$/, (match, token: string) => {
    for (const [name, short] of streetTypes)
      if (token.length >= 3 && name.startsWith(token)) return ` ${short}`
    return match
  })
}

/** Normalize street type and ordinal spelling without removing house number punctuation. */
export function addressLookupKey(borough: string, number: string, street: string) {
  const name = street
    .toUpperCase()
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\b(\d+)(ST|ND|RD|TH)\b/g, "$1")
    .replace(/^EAST (?=\d)/, "E ")
    .replace(/^WEST (?=\d)/, "W ")
    .replace(
      /\b[A-Z]+\.?$/,
      (word) => streetTypes.get(word.replace(/\.$/, "")) ?? word.replace(/\.$/, ""),
    )
  const alias = streetAliases.get(`${borough}:${name}`)
  const canonical = borough === "4" ? name.replace(/^BEACH (?=\d+ ST$)/, "BCH ") : name
  return `${borough}:${number}:${alias ?? canonical}`
}

const streetAliases = new Map([
  ["2:GRAND CONCOURSE", "GRAND CONC"],
  ["1:FDR DR", "FRANKLIN D ROOSEVELT DR"],
  ["3:EAST NEW YORK AVE", "E NEW YORK AVE"],
  ["5:MCCLEAN AVE", "MC CLEAN AVE"],
])

const avenues =
  "FIRST SECOND THIRD FOURTH FIFTH SIXTH SEVENTH EIGHTH NINTH TENTH ELEVENTH TWELFTH".split(" ")
/** Normalize listing locality and state punctuation before exact matching or prefix lookup. */
export function normalizeListingAddress(text: string) {
  return text
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ")
    .replace(/\s*,\s*/g, ", ")
    .replace(/,? (?:APARTMENT |APT\.? |UNIT |# *)[A-Z0-9-]+(?=,|$)/g, "")
    .replace(/,? (?:NEW YORK|N\.?Y\.?)(?= \d{5}$|$)/, (state, offset, whole: string) =>
      /,\s*(MANHATTAN|BRONX|BROOKLYN|QUEENS|STATEN ISLAND|NEW YORK|ASTORIA|FLUSHING|LONG ISLAND CITY|JAMAICA)$/.test(
        whole.slice(0, offset),
      )
        ? ""
        : state,
    )
    .replace(/, NEW YORK(?= \d{5}$|$)/, ", MANHATTAN")
    .replace(/, (ASTORIA|FLUSHING|LONG ISLAND CITY|JAMAICA)(?= \d{5}$|$)/, ", QUEENS")
    .replace(/, THE BRONX\b/, ", BRONX")
    .replace(/ ([^,]+?) (MANHATTAN|BRONX|BROOKLYN|QUEENS|STATEN ISLAND)(?= \d{5}$|$)/, " $1, $2")
    .replace(
      /^(\d+[A-Z]? )([A-Z]+)(?= AVE(?:NUE|\.)?, MANHATTAN\b)/,
      (match, prefix: string, word: string) => {
        const index = avenues.indexOf(word)
        return index < 0 ? match : `${prefix}${index + 1}`
      },
    )
}

/** Require borough context. Only a clearly marked trailing unit can be discarded. */
export function parseNycAddress(text: string) {
  const parts = normalizeListingAddress(text).match(
    /^(\d+(?:-\d+)?)([A-Z]| \d+\/\d+)? (.+?), *(MANHATTAN|BRONX|BROOKLYN|QUEENS|STATEN ISLAND)(?:,? (?:NY )?(\d{5}))?$/,
  )
  if (!parts) return null
  const street = parts[3]!.replace(/,? (?:APT\.? |UNIT |# *)[A-Z0-9-]+$/, "")
  if (street.includes(",") || street.includes("#")) return null
  return {
    key: addressLookupKey(String(nycBoroughs.indexOf(parts[4]!) + 1), parts[1]!, street),
    suffix: parts[2]?.trim() ?? "",
    zip: parts[5],
  }
}
