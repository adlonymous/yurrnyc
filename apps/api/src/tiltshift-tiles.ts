/** Read a single original Tiltshift tile from a bounded 2×2 NYC survey block. */
export async function tiltshiftTile(
  request: Request,
  assets?: { fetch(request: Request): Promise<Response> },
) {
  const url = new URL(request.url)
  const match = /^\/v1\/map\/3d\/([0-3]|paint)\/(-?\d{1,2})_(-?\d{1,2})\.bkt$/.exec(url.pathname)
  if (!match || !assets) return new Response(null, { status: 404 })
  if (request.method !== "GET" && request.method !== "HEAD")
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } })
  const x = Number(match[2]),
    y = Number(match[3])
  const file = `/nyc/tiltshift/blocks/${match[1]}/${Math.floor(x / 2)}_${Math.floor(y / 2)}.bin`
  const block = await assets.fetch(new Request(new URL(file, url)))
  if (!block.ok) return new Response(null, { status: block.status })
  const bytes = await block.arrayBuffer()
  if (bytes.byteLength < 20 || bytes.byteLength > 2 ** 20)
    return new Response(null, { status: 502 })
  const index = new DataView(bytes)
  const slot = (y & 1) * 2 + (x & 1)
  const start = index.getUint32(slot * 4, true)
  const end = index.getUint32(slot * 4 + 4, true)
  if (start < 20 || end < start || end > bytes.byteLength)
    return new Response(null, { status: 502 })
  if (start === end) return new Response(null, { status: 404 })
  return new Response(request.method === "HEAD" ? null : bytes.slice(start, end), {
    headers: { "Content-Type": "application/octet-stream", "Content-Length": String(end - start) },
  })
}
