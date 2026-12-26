import { test, expect } from "@playwright/test"

for (const vector of [false, true]) {
  test(`Stop highlights are temporary in ${vector ? "MapLibre" : "Leaflet"}`, async ({ page }) => {
    test.skip(!process.env.TRANSPORT || (vector && !process.env.VECTOR_MAP))
    await page.setViewportSize({ width: vector ? 390 : 980, height: 690 })
    for (const [center, layers, services] of [
      ["40.649458,-73.9633573", "transit", "B · Q"],
      ["40.872562,-73.888156", "bus", "Bx25 · Bx26"],
      ["40.642462,-73.961532", "bus", "B103"],
    ] as const) {
      await page.goto(`/${vector ? "?map=vector" : ""}#view=${center},15&overlays=${layers}`, {
        waitUntil: "networkidle",
      })
      const box = (await page.locator("#map").boundingBox())!
      const lanes = page.locator('.leaflet-mobility-lines-pane path[stroke="#5724c7"]')
      const ordinaryStops = page.locator('.leaflet-overlay-pane path[fill="#a33700"]')
      const checkB103 = !vector && services === "B103"
      if (checkB103) {
        await expect(lanes.first()).toBeVisible()
        await expect(ordinaryStops.first()).toBeVisible()
      }
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      await expect(page.locator(".route-focus")).toHaveText(`Highlighted: ${services}`)
      await expect(page.locator("#map.bus-stop-focus")).toHaveCount(layers === "bus" ? 1 : 0)
      const pane = page.locator(".leaflet-route-focus-pane canvas")
      const connected = page.locator(
        '.leaflet-overlay-pane circle[fill="#fff"],.leaflet-overlay-pane path[fill="#fff"][stroke="#a33700"]',
      )
      if (!vector && layers === "bus") {
        await expect(page.locator(".leaflet-busRoutes-pane")).toHaveCSS("visibility", "hidden")
        await expect(page.locator(".leaflet-tile-pane")).toHaveCSS("opacity", "1")
        await expect(page.locator(".leaflet-subwayRoutes-pane")).toHaveCSS("opacity", "1")
        await expect.poll(() => connected.count()).toBeGreaterThan(1)
        await expect(ordinaryStops).toHaveCount(0)
        await expect(lanes).toHaveCount(0)
      }
      if (!vector) await expect(pane).toBeVisible()
      await page.locator(".maplibregl-popup-close-button,.leaflet-popup-close-button").click()
      await expect(page.locator(".route-focus")).toHaveCount(0)
      await expect(page.locator("#map.bus-stop-focus")).toHaveCount(0)
      await expect(pane).toHaveCount(0)
      await expect(connected).toHaveCount(0)
      if (checkB103) {
        await expect(lanes.first()).toBeVisible()
        await expect(ordinaryStops.first()).toBeVisible()
      }
      if (!vector)
        await expect(page.locator(".leaflet-busRoutes-pane")).toHaveCSS("visibility", "visible")
      expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("overlays")).toBe(layers)
      await page.goto("about:blank")
    }
  })
  test(`Transport dots and sign lines retain rent and density selections in ${vector ? "MapLibre" : "Leaflet"}`, async ({
    page,
  }) => {
    test.skip(!process.env.TRANSPORT || (vector && !process.env.VECTOR_MAP))
    const base = vector ? "/?map=vector" : "/"
    await page.setViewportSize({ width: vector ? 380 : 1000, height: 760 })
    const requests: string[] = []
    page.on("request", (r) => requests.push(r.url()))
    for (const [center, id, expected] of [
      ["40.649458,-73.9633573", "transit", "Church Av"],
      ["40.644919,-73.960078", "bus", "901805"],
      ["40.647134,-73.961474", "parking", "SANITATION BROOM"],
      ["40.641752,-73.963239", "parking", "PAY-BY-CELL"],
      ["40.649279,-73.963448", "bus,busRoutes", "B35 ·"],
      ["40.648994,-73.963409", "transit,subwayRoutes", "6 Avenue Express"],
      ["40.604715,-73.972257", "transit", "6 Avenue Local"],
    ]) {
      await page.goto(`${base}#view=${center},17&overlays=${id}&market=neighborhood`, {
        waitUntil: "networkidle",
      })
      await expect(page.locator("#market-legend")).toBeVisible()
      await expect(page.locator("#heat-legend")).toBeHidden()
      const box = (await page.locator("#map").boundingBox())!
      await expect(async () => {
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
        await expect(page.locator(".transport-popup")).toContainText(expected!, { timeout: 500 })
      }).toPass({ timeout: 5000 })
      if (expected === "6 Avenue Local") {
        const route = page.locator(".subway-line")
        await expect(route.locator(".station-routes span")).toHaveText("F")
        await expect(route.locator("button")).toHaveCount(2)
        await expect(route.locator("a")).toHaveAttribute("href", "https://data.ny.gov/d/s692-irgq")
        await route.getByRole("button", { name: /Kings Hwy/ }).click()
        await expect(page.locator(".subway-popup .station-head")).toContainText("Kings Hwy")
        await expect(page.locator(".subway-popup .departures")).toBeVisible()
      } else if (expected === "PAY-BY-CELL") {
        const curb = page.locator(".curb-popup")
        await expect(curb.locator("parking-status")).toHaveCount(1)
        await expect(curb.locator(".curb-hours")).toHaveText(
          "Monday, Wednesday, Friday · 12 AM–3 AM",
        )
        await expect(curb).toContainText("Mon–Sat · 8 AM–10 PM")
        await expect(curb).toContainText("2 hours")
        await expect(curb.locator("details p")).toHaveCount(3)
        await expect(curb.locator("details p").first()).toBeHidden()
      } else if (id === "parking") {
        const curb = page.locator(".curb-popup")
        await expect(curb.locator(".station-head")).toContainText("North side")
        await expect(curb.locator(".curb-hours")).toHaveText("Monday, Thursday · 11:30 AM–1 PM")
        await curb.locator("summary").click()
        await expect(curb.locator("details p")).toBeVisible()
        await expect(curb.locator("details small")).toContainText("PS-16B")
      }
      await page.goto("about:blank")
    }
    await page.goto(`${base}#view=40.647134,-73.961474,13&overlays=noise,sanitation`)
    await page.locator("#open-picker").click()
    await expect(
      page
        .locator("#city-options h3:has-text('Neighborhood conditions') + .city-layer-grid")
        .getByRole("button", { name: "Illegal parking" }),
    ).toBeVisible()
    await expect(page.getByRole("button", { name: "Metered parking", exact: true })).toHaveCount(0)
    const transit = page.locator("#city-options h3:has-text('Transit') + .city-layer-grid")
    await expect(transit.getByRole("button", { name: "Parking", exact: true })).toBeVisible()
    for (const name of ["Subway", "Bus", "Parking"])
      await page.getByRole("button", { name, exact: true }).click()
    await page.keyboard.press("Escape")
    await page.reload({ waitUntil: "networkidle" })
    await expect(page.locator("#layer-count")).toHaveText("5")
    await expect(page.locator("#transport-status")).toContainText("Zoom in")
    await expect(page.locator("#heat-layer")).toHaveValue("noise")
    await expect(page.locator("#heat-second")).toHaveValue("sanitation")
    expect(requests.some((url) => /layers\/(parking|transit|bus)\/overview/.test(url))).toBe(false)
    await page.locator("#open-picker").click()
    await page.locator("#clear-layers").click()
    await expect(page.locator("#layer-count")).toBeEmpty()
    await expect(page).not.toHaveURL(/Routes/)
  })
}

test("Nearby bus stops show routes and a dated source at Albemarle", async ({ page }) => {
  test.skip(!process.env.TRANSPORT || !process.env.CITYWIDE)
  await page.goto("/")
  const field = page.getByLabel("Street address and borough")
  await field.fill("1911 Albemarle Rd, Brooklyn")
  await field.press("Enter")
  const section = page.locator("#places details").filter({ hasText: "Bus stops" })
  await section.locator("summary").click()
  await expect(section).toContainText("MTA boarding stops")
  await expect(section).toContainText("T464 (shuttle)")
  await expect(page).toHaveURL(/bus=963a7feb/)
  await section.locator("button").first().click()
  await expect(page.locator(".bus-popup .station-head")).toBeVisible()
  await expect(page.locator(".route-focus")).toContainText("Highlighted:")
})
