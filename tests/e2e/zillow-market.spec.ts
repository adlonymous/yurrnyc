import { test, expect } from "@playwright/test"

test("rent opens by default and an explicitly cleared map survives reload", async ({ page }) => {
  test.skip(!process.env.ZILLOW_MARKET)
  await page.goto("/")
  await expect(page.locator("#market-legend")).toBeVisible()
  await expect(page.locator("#market-scale span")).toHaveText(["$1,941", "$3,000", "$8,848"])
  await page.locator("#open-picker").click()
  await page.locator("#clear-layers").click()
  await page.reload()
  await expect(page.locator("#market-measure")).toHaveValue("")
  await expect(page.locator("#market-legend")).toBeHidden()
  await page.getByLabel("YurrNYC home").click()
  await expect(page.locator("#market-legend")).toBeVisible()
})

for (const vector of [false, true]) {
  test(`Zillow ZIP market in ${vector ? "MapLibre" : "Leaflet"}`, async ({ page }) => {
    test.skip(!process.env.ZILLOW_MARKET || (vector && !process.env.VECTOR_MAP))
    await page.setViewportSize({ width: vector ? 1024 : 375, height: 710 })
    const errors: string[] = []
    page.on("pageerror", (error) => errors.push(error.message))
    await page.goto(
      `/${vector ? "?map=vector" : ""}#view=40.647275,-73.961411,${vector ? 12 : 13}&overlays=noise&market=rent`,
      { waitUntil: "networkidle" },
    )
    await expect(page.locator("#market-legend")).toContainText("Monthly asking rent")
    await expect(page.locator("#heat-legend")).toBeHidden()
    const box = (await page.locator("#map").boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    const summary = page.locator("#map .market-summary")
    for (const text of ["11226", "$2,954", "+5.7%", "$801,874", "+3.2%", "46/100 across 152"])
      await expect(summary).toContainText(text)
    await page.locator(".leaflet-popup-close-button,.maplibregl-popup-close-button").click()
    await page.locator("#open-picker").click()
    await page.locator("#market-measure").selectOption("homeChange")
    await page.locator("#close-picker").click()
    await expect(page.locator("#market-legend")).toContainText("Annual value change")
    await expect(page).toHaveURL(/market=homeChange/)
    await page.locator("#open-picker").click()
    await page.locator("#market-measure").selectOption("")
    await page.locator("#close-picker").click()
    await expect(page.locator("#heat-legend")).toBeVisible()
    const search = page.getByLabel("Street address and borough")
    await search.fill("1911 Albemarle Rd Brooklyn")
    await search.press("Enter")
    await expect(page.locator("#address-market")).toContainText("$2,954")
    expect(errors).toEqual([])
  })
}
