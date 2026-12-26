import { createHash } from "node:crypto"
import { gzipSync } from "node:zlib"
import { afterEach, expect, it, vi } from "vitest"
import { createTiltshiftBinLookup } from "../apps/api/explorer/tiltshift-bins"

const model = {
  city: "new-york",
  height: 20,
  center: [-73.96138119723571, 40.64745714689319] as [number, number],
  seed: 196,
}
function fixture() {
  const bytes = gzipSync(JSON.stringify([[42191, -162474, 196, 3117134, 1073032, 5, -20, 8]]))
  const manifest = {
    version: 1,
    release: "2d78e076b2b0a7fe",
    geometry: "test",
    origin: [-73.9926, 40.7389],
    scale: [84466.32370593339, 111048.86445459913],
    districts: { "1_-5": createHash("sha256").update(bytes).digest("hex") },
    landmarks: { flatiron: [1016278, 507159] },
  }
  const requests = vi.fn(async (path: string) => {
    if (path.endsWith("/manifest.json")) return Response.json(manifest)
    if (path.endsWith("/1_-5.bin")) return new Response(bytes)
    throw new Error("Unexpected BIN district")
  })
  vi.stubGlobal("fetch", requests)
  return requests
}
afterEach(() => {
  vi.unstubAllGlobals()
})

it("matches the exact survey anchor and seed across a negative district boundary", async () => {
  const requests = fixture()
  const lookup = createTiltshiftBinLookup("test")
  expect(await lookup(model)).toEqual([3117134, 1073032])
  expect(await lookup({ ...model, seed: 195 })).toBeUndefined()
  expect(
    await lookup({
      ...model,
      center: [model.center[0] + 0.0625 / 84466.32370593339, model.center[1]],
    }),
  ).toBeUndefined()
  expect(requests).toHaveBeenCalledTimes(2)
})
it("never substitutes a survey building for an unverified landmark", async () => {
  const requests = fixture()
  const lookup = createTiltshiftBinLookup("test")
  expect(await lookup({ ...model, id: "flatiron" })).toEqual([1016278, 507159])
  expect(await lookup({ ...model, id: "unverified" })).toBeUndefined()
  expect(await lookup({ ...model, city: "elsewhere" })).toBeUndefined()
  expect(requests).toHaveBeenCalledTimes(1)
})
it("rejects 3D links built for a different NYC footprint snapshot", async () => {
  fixture()
  await expect(createTiltshiftBinLookup("different")(model)).rejects.toThrow("release mismatch")
})
