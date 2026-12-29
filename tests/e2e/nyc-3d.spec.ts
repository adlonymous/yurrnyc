import { expect, test } from "@playwright/test"

test.beforeEach(() => {
  test.skip(!process.env.NYC_3D || !process.env.VECTOR_MAP)
})

test("compass turns the 3D view by button, keyboard and drag, then resets north", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 812 })
  await page.goto("/?map=vector&mode=3d#view=40.647457,-73.961381,18&overlays=", {
    waitUntil: "networkidle",
  })
  const north = page.getByRole("button", { name: "Reset map to north" })
  const needle = north.locator("svg")
  await page.getByRole("button", { name: "Rotate right" }).click()
  await expect(needle).toHaveAttribute("style", /rotate\(-15deg\)/)
  await north.press("ArrowLeft")
  await expect(needle).toHaveAttribute("style", /rotate\(0deg\)/)
  await north.hover()
  const box = (await north.boundingBox())!
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 - 60, box.y + box.height / 2)
  await page.mouse.up()
  await expect(needle).toHaveAttribute("style", /rotate\(60deg\)/)
  await north.click()
  await expect(needle).toHaveAttribute("style", /rotate\(0deg\)/)
  await expect(page.locator("#city-view")).toHaveAttribute("aria-pressed", "true")
})

test("3D survives zooming out to the city and back to street level", async ({ page }) => {
  test.setTimeout(60000)
  await page.setViewportSize({ width: 700, height: 540 })
  const downloads: string[] = []
  page.on("request", (request) => downloads.push(new URL(request.url()).pathname))
  await page.goto("/?map=vector&flatbush=3d#view=40.64727,-73.96141,16")
  const city = page.locator("#city-view")
  await expect(page.locator(".vector-credit")).toContainText("Tiltshift")
  let previous = 16
  for (const zoom of [15, 14, 13, 12, 13, 14, 15, 16]) {
    await page
      .locator(zoom < previous ? ".maplibregl-ctrl-zoom-out" : ".maplibregl-ctrl-zoom-in")
      .click()
    previous = zoom
    await expect
      .poll(() => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("view")?.split(",")[2])
      .toBe(zoom.toFixed(2))
    await expect(city).toHaveAttribute("aria-pressed", "true", { timeout: 1000 })
  }
  await expect(page.locator(".vector-credit")).toContainText("Tiltshift")
  expect(downloads.filter((path) => path.endsWith("/ground.bin"))).toHaveLength(1)
  expect(downloads.filter((path) => path.endsWith("/landmarks.bin"))).toHaveLength(1)
  expect(
    downloads.filter((path) => path.endsWith("-small.bkm") || path.startsWith("/v1/map/3d/0/")),
  ).toEqual([])
  await page.locator("#flat-view").click()
  await expect(city).toHaveAttribute("aria-pressed", "false")
})

test("a missing overview pack falls back to original city tiles", async ({ page }) => {
  await page.setViewportSize({ width: 520, height: 490 })
  await page.route("**/tiltshift/ground.bin", (route) => route.abort())
  const tile = page.waitForResponse((r) => r.url().includes("/v1/map/3d/0/") && r.ok())
  await page.goto("/?map=vector&mode=3d#view=40.74106,-73.98963,12")
  await tile
  await expect(page.locator("#city-view")).toHaveAttribute("aria-pressed", "true")
})

test("3D opens at the current Leaflet location and reports WebGL fallback", async ({ page }) => {
  const city = page.getByRole("button", { name: "3D", exact: true })
  await page.goto("/#view=40.74106,-73.98963,18&overlays=transit", { waitUntil: "networkidle" })
  await expect(city).toBeVisible({ timeout: 1500 })
  await city.click()
  await expect(page.locator(".vector-credit")).toContainText("Tiltshift")
  await expect(page).toHaveURL(/mode=3d/)
  expect(decodeURIComponent(page.url())).toContain("40.74106,-73.98963,17.00&overlays=transit")
  await page.route("**/nyc/vector.json", (route) => route.abort())
  await page.goto("/?map=vector&fallback=1#view=40.64727,-73.96141,17", {
    waitUntil: "networkidle",
  })
  await expect(city).toBeVisible()
  await city.click()
  await expect(page.locator(".map-dimension")).toContainText("WebGL")
})

test("Flatbush loads local 3D tiles on demand and retains the selected stop", async ({ page }) => {
  test.skip(!process.env.TRANSPORT)
  const tiles: string[] = []
  page.on("response", (response) => {
    if (/\/nyc\/tiltshift\/|\/v1\/map\/3d\//.test(response.url()) && response.ok())
      tiles.push(response.url())
  })
  await page.goto("/?map=vector#view=40.649458,-73.9633573,17&overlays=transit,subwayRoutes", {
    waitUntil: "networkidle",
  })
  const box = (await page.locator("#map").boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(page.locator(".route-focus")).toHaveText("Highlighted: B · Q")
  expect(tiles).toEqual([])
  const view = page.url()
  await page.getByRole("button", { name: "3D", exact: true }).click()
  await expect.poll(() => tiles.some((url) => url.endsWith(".bkt"))).toBe(true)
  await expect(page.locator(".route-focus")).toHaveText("Highlighted: B · Q")
  await page.getByRole("button", { name: "2D", exact: true }).click()
  await expect(page.locator(".vector-credit")).not.toContainText("Tiltshift")
  await expect(page.locator(".route-focus")).toHaveText("Highlighted: B · Q")
  await expect(page).toHaveURL(view)
})

test("3D restores the Flatbush investigation and handles missing tiles", async ({ page }) => {
  test.skip(!process.env.CITYWIDE)
  await page.setViewportSize({ width: 390, height: 812 })
  await page.goto("/?map=vector")
  const search = page.getByLabel("Street address and borough")
  await search.fill("1911 Albemarle Rd Brooklyn")
  await search.press("Enter")
  await expect(page.locator("#district")).toContainText("Flatbush")
  const city = page.getByRole("button", { name: "3D", exact: true })
  await city.click()
  await expect(page.locator(".vector-credit")).toContainText("Tiltshift")
  await expect(page.locator(".pin")).toBeVisible()
  await page.getByRole("button", { name: "2D", exact: true }).click()
  await expect(page.locator("#district")).toContainText("Flatbush")
  await page.route("**/tiltshift/catalog.json", (route) => route.abort())
  await city.click()
  await expect(page.locator(".map-dimension")).toContainText("3D unavailable")
  await expect(city).toHaveAttribute("aria-pressed", "false")
  await expect(page.locator(".pin")).toBeVisible()
})

test("3D roof clicks resolve a source BIN and open the selected address", async ({ page }) => {
  test.skip(!process.env.CITYWIDE)
  test.setTimeout(60000)
  await page.setViewportSize({ width: 1024, height: 780 })
  for (const [view, citation, address] of [
    ["40.74106,-73.98963,17", "1016278 · NYC footprint 507159", "175 5 AVE"],
    ["40.641402,-73.962217,18", "3118784 · NYC footprint 686791", "383 E  17 ST"],
    ["40.647457,-73.961381,18", "3117134 · NYC footprint 1073032", "1911 ALBEMARLE RD"],
  ] as const) {
    await page.goto(`/?map=vector&mode=3d#view=${view}&overlays=`, { waitUntil: "networkidle" })
    await expect(async () => {
      await page.mouse.click(512, 387)
      await expect(page.locator(".model-bin")).toHaveText(`BIN ${citation}`, { timeout: 2000 })
    }).toPass({ timeout: 14000 })
    await expect(page.locator(".building-choices")).toContainText(address)
  }
  await page.getByRole("button", { name: /1911 ALBEMARLE RD/ }).click()
  await expect(page.locator("#district")).toContainText("Flatbush")
  await expect(page.locator("#city-view")).toHaveAttribute("aria-pressed", "true")
})

test("damaged 3D BIN data never falls through to the projected footprint", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 780 })
  const lookups: string[] = []
  page.on("request", (r) => {
    if (r.url().includes("/v1/addresses?bin=")) lookups.push(r.url())
  })
  await page.route("**/tiltshift/bins/1_-5.bin", (route) => route.fulfill({ body: "damaged" }))
  await page.goto("/?map=vector&mode=3d#view=40.647457,-73.961381,18&overlays=", {
    waitUntil: "networkidle",
  })
  await expect(async () => {
    await page.mouse.click(512, 387)
    await expect(page.locator(".model-bin")).toContainText("unavailable", { timeout: 1500 })
  }).toPass({ timeout: 12000 })
  expect(lookups).toEqual([])
  await page.locator("#flat-view").click()
  await expect(page.locator(".model-bin")).toHaveCount(0)
})

test("NYC survey tiles load across boroughs without dropping 3D", async ({ page }) => {
  test.setTimeout(60000)
  await page.setViewportSize({ width: 690, height: 540 })
  await page.goto("/?map=vector#view=40.64727,-73.96141,17")
  await page.locator("#city-view").click()
  await expect(page.locator(".vector-credit")).toContainText("Tiltshift")
  for (const center of [
    "40.75950,-73.83030",
    "40.82700,-73.92600",
    "40.64370,-74.07600",
    "40.74106,-73.98963",
  ]) {
    const detail = page.waitForResponse((r) => r.url().includes("/v1/map/3d/3/") && r.ok())
    await page.evaluate((pos) => (location.hash = `view=${pos},17&overlays=`), center)
    await detail
    await page.waitForLoadState("networkidle")
    await expect(page.locator("#city-view")).toHaveAttribute("aria-pressed", "true")
    await expect(page.locator(".vector-credit")).toContainText("Tiltshift")
  }
})
