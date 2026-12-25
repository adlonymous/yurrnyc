import { test, expect } from "@playwright/test"

test("rent opens by default and an explicitly cleared map survives reload", async ({ page }) => {
  test.skip(!process.env.STREETEASY)
  await page.goto("/")
  await expect(page.locator("#market-legend")).toBeVisible()
  await expect(page.locator("#market-scale span")).toHaveText(["≤$1,500", "$4,500", "$7,500+"])
  await page.locator("#open-picker").click()
  await page.locator("#clear-layers").click()
  await page.reload()
  await expect(page.locator("#market-measure")).toHaveValue("")
  await expect(page.locator("#market-legend")).toBeHidden()
  await page.getByLabel("YurrNYC home").click()
  await expect(page.locator("#market-legend")).toBeVisible()
})

for (const vector of [false, true]) {
  test(`StreetEasy bedroom links and source medians in ${vector ? "MapLibre" : "Leaflet"}`, async ({
    page,
  }) => {
    test.skip(!process.env.STREETEASY || (vector && !process.env.VECTOR_MAP))
    await page.setViewportSize({ width: vector ? 360 : 1080, height: 740 })
    const base = `/${vector ? "?map=vector" : ""}#view=`
    await page.goto(`${base}40.647275,-73.961411,13&market=neighborhood`, {
      waitUntil: "networkidle",
    })
    const sizes = page.locator("#rent-bedrooms")
    await sizes.selectOption("twoBed")
    await expect(page).toHaveURL(/market=twoBed/)
    await page.reload({ waitUntil: "networkidle" })
    await expect(sizes).toHaveValue("twoBed")
    const box = (await page.locator("#map").boundingBox())!
    const tap = () => page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await tap()
    const popup = page.locator("#map .market-summary")
    await expect(popup).toContainText("Prospect Park South")
    await expect(popup.locator(".selected-rent")).toContainText("$3,750")
    await page.goto(`${base}40.65,-73.953,13&market=twoBed`)
    await expect(popup).toHaveCount(0)
    await tap()
    await expect(popup).toContainText("Flatbush")
    await expect(popup.locator(".selected-rent")).toContainText("$3,399")
  })
}
