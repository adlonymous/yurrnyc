import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createHash } from "node:crypto"

const base = process.env.SMOKE_URL ?? "https://yurrnyc.kernux.org"
const assets = ".alchemy/production-dist/public"
const manifest = JSON.parse(readFileSync(`${assets}/nyc/vector.json`, "utf8"))
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex")
async function check(path, status, init) {
  const response = await fetch(new URL(path, base), {
    redirect: "manual",
    signal: AbortSignal.timeout(30000),
    ...init,
  })
  assert.equal(response.status, status, path)
  return response
}
for (const path of [
  "/",
  "/explorer.js",
  "/nyc/mobility/recreation.bin",
  "/nyc/rodent-lots/index.json",
  "/mta-station.svg",
  "/nyc/streeteasy/areas.bin",
  "/vector/worker.js",
]) {
  const response = await check(path, 200)
  assert.equal(
    digest(new Uint8Array(await response.arrayBuffer())),
    digest(readFileSync(assets + (path === "/" ? "/index.html" : path))),
    path,
  )
}
for (const path of [
  "/hpd-history/manifest.json",
  "/hpd-history/0.bin",
  "/nyc/zillow-market.bin",
  "/v1/amenities/none.ndjson",
]) {
  await check(path, 404)
}
const part = await check(`/v1/map/${manifest.sha256}/0`, 206, { headers: { Range: "bytes=0-127" } })
assert.equal((await part.arrayBuffer()).byteLength, 128)
assert.equal((await (await check("/health", 200)).json()).status, "ok")
const addresses = await check("/v1/addresses?q=1911%20Albemarle", 200)
assert.match(await addresses.text(), /3117134/)
assert.match(addresses.headers.get("Cache-Control") ?? "", /no-store/)
await check("/v1/neighborhood", 400, {
  method: "POST",
  body: JSON.stringify({ layer: "amenities" }),
})
console.log(
  "Production assets, release hashes, private exclusions, vector range and address lookup verified",
  base,
)
