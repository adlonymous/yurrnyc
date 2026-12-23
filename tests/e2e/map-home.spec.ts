import { test, expect } from "@playwright/test"

test("homepage starts without an address and the logo resets the map", async ({ page }) => {
  const investigations: string[] = []
  page.on("request", (request) => {
    if (request.url().includes("/v1/investigations")) investigations.push(request.url())
  })
  await page.goto("/")
  await expect(page.locator("aside")).toBeHidden()
  await expect(page.getByLabel("Street address and borough")).toHaveValue("")
  await expect(page.locator("#map")).toBeVisible()
  await expect(page.locator(".pin")).toHaveCount(0)
  await page.getByRole("button", { name: "Layers", exact: true }).click()
  await expect(page.locator("#city-options button[aria-pressed=true]")).toHaveCount(0)
  await page.getByRole("button", { name: "Noise", exact: true }).click()
  await expect(page).toHaveURL(/overlays=noise/)
  await page.getByRole("link", { name: "YurrNYC home" }).click()
  await expect(page.locator("#layer-picker")).toBeHidden()
  await expect(page.locator("#layer-count")).toBeEmpty()
  expect(investigations).toEqual([])
  await page.setViewportSize({ width: 320, height: 720 })
  await expect(page.getByLabel("Search address")).toBeInViewport()
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320)
})

test("city layers follow the viewport and survive investigation, close and reload", async ({
  page,
}) => {
  test.skip(!process.env.CITY_LAYERS, "Requires derived map tiles")
  const errors: string[] = []
  page.on("pageerror", (e) => errors.push(e.message))
  await page.goto("/#view=40.87033,-73.89013,14")
  await page.locator("#open-picker").click()
  for (const name of ["Sanitation", "Street & sidewalk", "Noise"]) {
    await page.getByRole("button", { name, exact: true }).click()
  }
  await expect(page.locator("#layer-status")).toContainText("Larger dots")
  await page.keyboard.press("Escape")
  await page.locator("#map .leaflet-interactive").first().dispatchEvent("click")
  await page.getByText("Zoom in to see individual records").click()
  await expect(page.locator("#layer-status")).toContainText("Select a dot")
  await page.locator("#map .leaflet-interactive").first().dispatchEvent("click")
  await expect(page.locator(".city-popup")).toHaveCount(1)
  await expect(page.locator(".city-popup")).toContainText("311")
  const field = page.getByLabel("Street address and borough")
  await field.fill("2860 Grand Concourse, Bronx")
  await field.press("Enter")
  await expect(page.locator("#identity")).toContainText("2017170")
  await expect(page.locator("#layer-count")).toHaveText("3")
  await page.getByLabel("Close investigation").click()
  await expect(page.locator("aside")).toBeHidden()
  await page.reload()
  await expect(page.locator("#layer-count")).toHaveText("3")
  await expect(page.locator("#layer-status")).toContainText("Select a dot")
  await page.getByLabel("YurrNYC home").click()
  await expect(page.locator("#map .leaflet-interactive")).toHaveCount(0)
  expect(errors).toEqual([])
})
