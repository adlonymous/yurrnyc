import type { Miniflare } from "miniflare"
import { createLocalWorker } from "../scripts/local-worker"
import { beforeAll, afterAll, expect, it } from "vitest"

let runtime: Miniflare
beforeAll(async () => {
  runtime = createLocalWorker()
  await runtime.ready
})
afterAll(async () => {
  await runtime?.dispose()
})

it("responds from the bundled workerd module", async () => {
  const response = await runtime.dispatchFetch("http://localhost/health")
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ service: "yurrnyc", status: "ok" })
})
it("returns meters for a WGS84 degree at the equator", async () => {
  const response = await runtime.dispatchFetch("http://localhost/v1/distance", {
    method: "POST",
    body: JSON.stringify({
      origin: { latitude: 0, longitude: 0 },
      destination: { latitude: 0, longitude: 1 },
    }),
  })
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({
    meters: expect.closeTo(111319.490793, 5),
    model: "WGS84",
  })
})
it.each([
  "{",
  "null",
  '{"origin":{"latitude":91,"longitude":0},"destination":{"latitude":0,"longitude":0}}',
])("rejects invalid payload %s", async (body) => {
  const result = await runtime.dispatchFetch("http://localhost/v1/distance", {
    method: "POST",
    body,
  })
  expect(result.status).toBe(400)
  expect(await result.json()).toEqual({ error: "Invalid distance request" })
})
it("rejects unknown routes and methods", async () => {
  expect((await runtime.dispatchFetch("http://localhost/unknown")).status).toBe(404)
  const response = await runtime.dispatchFetch("http://localhost/v1/distance")
  expect(response.status).toBe(405)
  expect(response.headers.get("allow")).toBe("POST")
})
