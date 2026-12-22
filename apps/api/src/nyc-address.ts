/** NYC borough codes follow AddressPoint, BIN and BBL conventions. */
export const nycBoroughs = ["MANHATTAN", "BRONX", "BROOKLYN", "QUEENS", "STATEN ISLAND"]

/** Footprint parcel references can disagree, especially for condos. */
export type NycAddressPoint = {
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

/** Require borough context. Only a clearly marked trailing unit can be discarded. */
export function parseNycAddress(text: string) {
  const parts = text
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ")
    .match(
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
