import { test, expect } from "@playwright/test"

for (const vector of [false, true]) {
  test(`HPD shading stays on adjacent Albemarle footprints in ${vector ? "MapLibre" : "Leaflet"}`, async ({
    page,
  }) => {
    test.skip(!process.env.HPD_FOOTPRINTS || (vector && !process.env.VECTOR_MAP))
    const errors: string[] = [],
      legacy: string[] = []
    page.on("pageerror", (error) => errors.push(error.message))
    page.on("request", (req) => {
      if (/layers\/(complaints|violations)\//.test(req.url())) legacy.push(req.url())
    })
    await page.setViewportSize({ width: 1080, height: 710 })
    await page.goto(
      `/${vector ? "?map=vector" : ""}#view=40.647275,-73.961411,${vector ? 12 : 13}&overlays=noise,complaints,violations`,
      { waitUntil: "networkidle" },
    )
    const measure = page.getByLabel("Building shading")
    await expect(measure).toHaveValue("violations")
    await expect(page.locator("#heat-layer")).toHaveValue("noise")
    await expect(page.locator("#heat-pair")).toBeHidden()
    await page.locator("#hpd-zoom").click()
    await expect(page.locator("#hpd-zoom")).toBeHidden()
    const bounds = (await page.locator("#map").boundingBox())!
    const x = bounds.x + bounds.width / 2 + 8,
      y = bounds.y + bounds.height / 2 - 20
    // Sample inside two real footprints, ~40 screen pixels apart.
    await expect
      .poll(async () => {
        const sample = await page.screenshot({ clip: { x: x - 2, y: y - 2, width: 50, height: 6 } })
        return page.evaluate(async (data) => {
          const image = new Image()
          image.src = `data:image/png;base64,${data}`
          await image.decode()
          const ctx = document.createElement("canvas").getContext("2d")!
          ctx.drawImage(image, 0, 0)
          const red = (i: number) => ctx.getImageData(i, 2, 1, 1).data[0]!
          return red(2) > red(34) && red(2) < 210 && red(34) > 120
        }, sample.toString("base64"))
      })
      .toBe(true)
    const summary = page.locator(".hpd-map-summary")
    await page.mouse.click(x, y)
    await expect(summary).toContainText("3117134")
    await expect(summary).toContainText("9 complaints · 12 problems")
    await expect(summary).toContainText("12 violations · 2 open")
    await expect(summary).toContainText("Violation count: 88/100")
    await page.locator(".leaflet-popup-close-button,.maplibregl-popup-close-button").click()
    await expect(summary).toHaveCount(0)
    await measure.selectOption("complaints")
    await page.mouse.click(x + 32, y)
    await expect(summary).toContainText("3117133")
    await expect(summary).toContainText("19 complaints · 35 problems")
    await expect(summary).toContainText("Complaint count:")
    await page.getByLabel("Date range").selectOption("2026-09-01")
    await expect(summary).toHaveCount(0)
    await expect(page.locator("#hpd-ramp")).toBeVisible()
    await page.mouse.click(x, y)
    await expect(summary).toContainText("No linked complaints")
    expect(legacy).toEqual([])
    expect(errors).toEqual([])
  })
}
