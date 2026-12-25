type Ring = [number, number][]
type Area = {
  name: string
  borough: string
  bounds: [number, number, number, number]
  rings: Ring[]
}
let boundaries: Promise<Area[]> | undefined

/** Lookup the address point in NYC DCP's 2020 statistical areas, including polygon holes. */
export function addressNeighborhood(areas: Area[], x: number, y: number, borough: string) {
  return areas.find(
    (area) => area.borough.toLowerCase() === borough.toLowerCase() && containsMapPoint(area, x, y),
  )?.name
}

/** Test longitude and latitude against one polygon with holes. */
export function containsMapPoint(
  { bounds: [west, south, east, north], rings }: Pick<Area, "bounds" | "rings">,
  x: number,
  y: number,
) {
  function inside(ring: Ring) {
    let hit = false
    let [a, b] = ring.at(-1)!
    for (const [c, d] of ring) {
      if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) hit = !hit
      a = c
      b = d
    }
    return hit
  }
  return (
    x >= west &&
    x <= east &&
    y >= south &&
    y <= north &&
    inside(rings[0]!) &&
    !rings.slice(1).some(inside)
  )
}

/** Share a local boundary load across searches; retain borough and ZIP on failure. */
export async function showNeighborhood(
  target: HTMLElement,
  location: { longitude: number; latitude: number },
  borough: string,
  signal: AbortSignal,
) {
  try {
    boundaries ??= fetch("/nyc-nta-2020.bin").then(async (response) => {
      if (!response.ok || !response.body) throw new Error("Neighborhood boundaries unavailable")
      return (await new Response(
        response.body.pipeThrough(new DecompressionStream("gzip")),
      ).json()) as Area[]
    })
    const name = addressNeighborhood(
      await boundaries,
      location.longitude,
      location.latitude,
      borough,
    )
    if (name && !signal.aborted) target.prepend(`${name} · `)
  } catch {
    boundaries = undefined
  }
}
