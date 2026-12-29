import type { R2Bucket } from "@cloudflare/workers-types"

/** Keep each map part below the staging REST upload limit. */
export const vectorPartSize = 32 * 1024 * 1024

/** Only serve bounded single ranges within one immutable PMTiles part. */
export async function vectorRange(request: Request, bucket: R2Bucket | undefined, key: string) {
  if (request.method !== "GET")
    return new Response(null, { status: 405, headers: { Allow: "GET" } })
  const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.get("range") ?? "")
  const start = Number(range?.[1]),
    end = Number(range?.[2])
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    end < start ||
    end >= vectorPartSize ||
    end - start >= 4 * 1024 * 1024
  )
    return new Response(null, { status: 416 })
  const file = await bucket?.get(key, { range: { offset: start, length: end - start + 1 } })
  if (!file) return new Response(null, { status: 404 })
  if (end >= file.size) return new Response(null, { status: 416 })
  return new Response(file.body as unknown as ReadableStream, {
    status: 206,
    headers: {
      "Content-Range": `bytes ${start}-${end}/${file.size}`,
      "Accept-Ranges": "bytes",
      "Content-Length": String(end - start + 1),
      "Content-Type": "application/octet-stream",
      "Cache-Control": "private, max-age=31536000, immutable",
      ETag: file.httpEtag,
    },
  })
}
