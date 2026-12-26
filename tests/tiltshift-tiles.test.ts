import { expect, it } from "vitest"
import { tiltshiftTile } from "../apps/api/src/tiltshift-tiles"

function tileRequest(tile: string, method = "GET") {
  return new Request(`https://example.org/v1/map/3d/${tile}.bkt`, { method })
}

function blockResponse(offsets = [20, 21, 23, 23, 26]) {
  const bytes = new Uint8Array(26)
  const index = new DataView(bytes.buffer)
  offsets.forEach((offset, i) => index.setUint32(i * 4, offset, true))
  bytes.set([1, 2, 3, 4, 5, 6], 20)
  return new Response(bytes)
}

it("reads the original survey tile across negative NYC grid coordinates", async () => {
  const assets = {
    async fetch(request: Request) {
      expect(new URL(request.url).pathname).toBe("/nyc/tiltshift/blocks/3/-1_-2.bin")
      return blockResponse()
    },
  }
  for (const [tile, expected] of [
    ["3/-2_-4", [1]],
    ["3/-1_-4", [2, 3]],
    ["3/-1_-3", [4, 5, 6]],
  ] as const) {
    const response = await tiltshiftTile(tileRequest(tile), assets)
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual(expected)
  }
  expect((await tiltshiftTile(tileRequest("3/-2_-3"), assets)).status).toBe(404)
  const head = await tiltshiftTile(tileRequest("3/-1_-3", "HEAD"), assets)
  expect(head.headers.get("Content-Length")).toBe("3")
  expect(head.body).toBeNull()
})

it("rejects invalid survey levels, writes and malformed tile offsets", async () => {
  const assets = { fetch: async () => blockResponse([20, 27, 27, 27, 27]) }
  expect((await tiltshiftTile(tileRequest("4/0_0"), assets)).status).toBe(404)
  expect((await tiltshiftTile(tileRequest("3/0_0", "POST"), assets)).status).toBe(405)
  expect((await tiltshiftTile(tileRequest("paint/0_0"), assets)).status).toBe(502)
})
