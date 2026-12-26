type OverviewPack = { bytes: ArrayBuffer; offsets: Record<string, [number, number]> }
type PackName = "ground" | "landmarks"
const packs = new Map<PackName, Promise<OverviewPack | undefined>>()

function overviewPack(name: PackName) {
  const previous = packs.get(name)
  if (previous) return previous
  const pending = fetch(`/nyc/tiltshift/${name}.bin`, { priority: "low" })
    .then(async (response) => {
      if (!response.ok) throw new Error("NYC overview pack unavailable")
      const bytes = await response.arrayBuffer()
      const length = new DataView(bytes).getUint32(0, true)
      const offsets = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, length)))
      return { bytes: bytes.slice(4 + length), offsets }
    })
    .catch(() => undefined)
  packs.set(name, pending)
  return pending
}

/** Start both wide-view downloads together, only after 3D has been selected. */
export function warmTiltshiftOverview() {
  void overviewPack("ground")
  void overviewPack("landmarks")
}

/** Serve the SDK's wide-view requests from two shared downloads. Individual
 * request cancellation must not cancel the pack needed by other visible tiles. */
export async function fetchTiltshiftAsset(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : input, location.href)
  const ground = url.pathname.match(/^\/v1\/map\/3d\/(0\/-?\d+_-?\d+\.bkt)$/)?.[1]
  const model = url.pathname.match(/^\/nyc\/tiltshift\/new-york\/(landmarks\/[^/]+\.bkm)$/)?.[1]
  const key = ground ?? model
  if (
    url.origin === location.origin &&
    key &&
    (ground || model?.endsWith("-small.bkm") || packs.has("landmarks"))
  ) {
    const pack = await overviewPack(ground ? "ground" : "landmarks")
    init?.signal?.throwIfAborted()
    const range = pack?.offsets[key]
    if (pack && Array.isArray(range)) {
      const [start, size] = range
      if (start >= 0 && size > 0 && start + size <= pack.bytes.byteLength)
        return new Response(new Uint8Array(pack.bytes, start, size))
    }
  }
  return fetch(input, init)
}
