import { test, expect } from "@playwright/test"

test("housing controls keep the map legend and shared link in sync on phones", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto("/?map=leaflet#view=40.65,-73.953,13&market=twoBed&month=2019-01")
  await page.locator("#open-picker").click()
  const panel = page.locator(".market-controls")
  await expect(panel.getByRole("radio", { name: "Rentals" })).toBeChecked()
  await expect(panel.getByLabel("Bedrooms")).toHaveValue("twoBed")
  await panel.getByLabel("Bedrooms").selectOption("studio")
  await expect(page.locator("#rent-bedrooms")).toHaveValue("studio")
  await panel.getByRole("radio", { name: "Rentals" }).press("ArrowRight")
  await expect(panel.getByRole("radio", { name: "Sales" })).toBeChecked()
  await panel.getByLabel("Home type").selectOption({ label: "Condo" })
  await panel.getByLabel("Month").fill("2024-04")
  await expect(page).toHaveURL(/market=medianAskingPrice/)
  await expect(page).toHaveURL(/cut=2/)
  await expect(page).toHaveURL(/month=2024-04/)
  await panel.getByRole("radio", { name: "By ZIP" }).click()
  await expect(panel.getByLabel("Month")).toBeHidden()
  await expect(panel).toContainText("Zillow")
  await panel.getByRole("radio", { name: "Off" }).click()
  await expect(page.locator("#market-measure")).toHaveValue("")
  await expect(page).not.toHaveURL(/market=/)
})

for (const vector of [false, true]) {
  test(`StreetEasy historical frames, sales and playback in ${vector ? "MapLibre" : "Leaflet"}`, async ({
    page,
  }) => {
    test.skip(!process.env.STREETEASY || (vector && !process.env.VECTOR_MAP))
    const errors: string[] = []
    page.on("pageerror", (e) => errors.push(e.message))
    await page.setViewportSize({ width: vector ? 360 : 1100, height: 760 })
    await page.goto(
      `/${vector ? "?map=vector" : ""}#view=40.65,-73.953,13&market=twoBed&month=2019-01`,
      { waitUntil: "networkidle" },
    )
    const date = page.locator("#market-date"),
      month = page.locator("#market-month")
    await expect(date).toContainText("Jan 2019", { timeout: 10000 })
    const box = (await page.locator("#map").boundingBox())!
    async function inspect(value: string) {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      await expect(page.locator("#map .selected-rent")).toContainText(value)
      await page.locator(".leaflet-popup-close-button,.maplibregl-popup-close-button").click()
      await expect(page.locator("#map .selected-rent")).toHaveCount(0)
    }
    await inspect("$2,220")
    await page.locator("#open-picker").click()
    await page.locator("#market-measure").selectOption("rentalInventory")
    await page.locator("#close-picker").click()
    await expect(page.locator("#rent-bedrooms")).toHaveValue("twoBed")
    await expect(page.locator("#market-legend b")).toHaveText("Rental listings")
    await inspect("406")
    await page.locator("#open-picker").click()
    await page.locator("#market-measure").selectOption("medianSalesPrice")
    await page.locator("#close-picker").click()
    await page.getByLabel("Property type").selectOption({ label: "Condo" })
    await expect(page.locator("#market-legend")).toHaveAttribute("aria-busy", "false")
    await inspect("$855,330")
    await page.reload({ waitUntil: "networkidle" })
    await expect(page.getByLabel("Property type")).toHaveValue("2")
    await expect(month).toHaveValue("2019-01")
    await expect(month).toBeHidden()
    await page.locator("#market-history summary").press("Enter")
    await expect(month).toBeVisible()
    await month.fill("2026-09")
    await page.locator("#market-play").click()
    await expect(date).toContainText("Nov 2026")
    await expect(page.locator("#market-play")).toHaveText("Play")
    await date.click()
    await expect(month).toBeHidden()
    await inspect("$545,000")
    expect(errors).toEqual([])
  })
}

test("rent opens by default and an explicitly cleared map survives reload", async ({ page }) => {
  test.skip(!process.env.STREETEASY)
  await page.goto("/")
  await page.locator("#explore-map").click()
  await expect(page.locator("#market-legend")).toBeVisible()
  await expect(page.locator("#market-slider")).toBeHidden()
  expect((await page.locator("#market-legend").boundingBox())!.height).toBeLessThan(140)
  await expect(page.locator("#market-scale span")).toHaveText(["≤$1,500", "$4,500", "$7,500+"])
  await page.locator("#open-picker").click()
  await page.locator("#clear-layers").click()
  await page.reload()
  await expect(page.locator("#market-measure")).toHaveValue("")
  await expect(page.locator("#market-legend")).toBeHidden()
  await page.getByLabel("YurrNYC home").click()
  await expect(page.locator("#welcome-copy")).toBeVisible()
  await page.locator("#explore-map").click()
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
    await page.goto(`${base}40.65,-73.953,13&market=twoBed`, { waitUntil: "networkidle" })
    await expect(popup).toHaveCount(0)
    await tap()
    await expect(popup).toContainText("Flatbush")
    await expect(popup.locator(".selected-rent")).toContainText("$3,399")
  })
}
