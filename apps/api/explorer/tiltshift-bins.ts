import type { TiltshiftLayer } from "@tiltshift-maps/sdk"

type Building = NonNullable<ReturnType<TiltshiftLayer["buildingAt"]>>
type Citation = [bin: number, footprint: number]
type SurveyRow = [number, number, number, ...Citation, number, number, number]
type Manifest = {
  version: number
  release: string
  geometry: string
  origin: [number, number]
  scale: [number, number]
  landmarks: Record<string, Citation>
  districts: Record<string, string>
}
const root = "/nyc/tiltshift/bins"

async function loadDistrict(key: string, expected: string): Promise<SurveyRow[]> {
  const response = await fetch(`${root}/${key}.bin`)
  if (!response.ok) throw new Error("NYC 3D BIN district unavailable")
  const bytes = await response.arrayBuffer()
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))
  if (Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("") !== expected)
    throw new Error("NYC 3D BIN district checksum mismatch")
  return new Response(
    new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")),
  ).json()
}

/** Resolve a depth-tested model against the exact survey anchor and seed. Never snap to a neighbor. */
export function createTiltshiftBinLookup(geometry: string) {
  let manifest: Manifest | undefined
  let cached: { key: string; rows: SurveyRow[] } | undefined
  return async (building: Building): Promise<Citation | undefined> => {
    if (building.city !== "new-york") return
    if (!manifest) {
      const response = await fetch(`${root}/manifest.json`)
      if (!response.ok) throw new Error("NYC 3D BIN manifest unavailable")
      const data: Manifest = await response.json()
      if (data.version !== 1 || data.release !== "2d78e076b2b0a7fe" || data.geometry !== geometry)
        throw new Error("NYC 3D BIN release mismatch")
      manifest = data
    }
    if (building.id)
      return Object.hasOwn(manifest.landmarks, building.id)
        ? manifest.landmarks[building.id]
        : undefined
    if (building.seed === undefined) return
    const [lon, lat] = building.center
    const x = (lon - manifest.origin[0]) * manifest.scale[0] * 16
    const y = (lat - manifest.origin[1]) * manifest.scale[1] * 16
    const ix = Math.round(x),
      iy = Math.round(y)
    if (Math.abs(x - ix) > 0.0001 || Math.abs(y - iy) > 0.0001) return
    const key = `${Math.floor(ix / 32768)}_${Math.floor(iy / 32768)}`
    const digest = manifest.districts[key]
    if (!digest) return
    if (cached?.key !== key) cached = { key, rows: await loadDistrict(key, digest) }
    const row = cached.rows.find(([a, b, seed]) => a === ix && b === iy && seed === building.seed)
    if (row) return [row[3], row[4]]
  }
}
