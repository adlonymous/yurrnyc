import { build } from "esbuild"
import { Miniflare, convertV4MiniflareOptions } from "miniflare"
import { expect, it } from "vitest"

it("pages through a coordinate group across D1 cells and excludes box corners", async () => {
  const bundle = await build({
    entryPoints: ["scripts/benchmarks/city-worker.ts"],
    bundle: true,
    format: "esm",
    write: false,
  })
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: bundle.outputFiles[0]!.text,
      compatibilityDate: "2026-12-01",
      d1Databases: ["INDEX"],
      bindings: { BENCH_SECRET: "fixture" },
    }),
  )
  async function post(path: string, data: unknown) {
    const response = await mf.dispatchFetch(`http://localhost/${path}`, {
      method: "POST",
      headers: { authorization: "Bearer fixture" },
      body: JSON.stringify(data),
    })
    expect(response.status).toBe(200)
    return response.json()
  }
  try {
    expect((await mf.dispatchFetch("http://localhost/init", { method: "POST" })).status).toBe(404)
    await post("init", {})
    const ids = Array.from({ length: 251 }, (_, i) => String(i))
    await post("seed", [
      ["8140:-14801", [[40.7, -74.0001, ["west"]]]],
      [
        "8140:-14800",
        [
          [40.7, -74, ids],
          [40.7008, -73.999, ["corner"]],
        ],
      ],
    ])
    const point = { latitude: 40.7, longitude: -74, radius: 100, offset: 0 }
    const expected = [...ids, "west"]
    expect(await post("query", { ...point, mode: "summary" })).toMatchObject({
      count: 252,
      ids: [],
      next: null,
    })
    expect(await post("query", { ...point, mode: "all" })).toMatchObject({ ids: expected })
    expect(await post("query", { ...point, mode: "page" })).toMatchObject({
      ids: expected.slice(0, 250),
      next: 250,
    })
    expect(await post("query", { ...point, mode: "page", offset: 250 })).toMatchObject({
      ids: expected.slice(250),
      next: null,
    })
  } finally {
    await mf.dispose()
  }
})
