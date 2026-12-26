import { expect, test } from "@playwright/test"

test.beforeEach(() => {
  test.skip(!process.env.FLATBUSH_3D || !process.env.VECTOR_MAP)
})

test("3D stays discoverable outside Flatbush and on the fallback map", async ({ page }) => {
  const city = page.getByRole("button", { name: "3D", exact: true })
  await page.goto("/?map=vector", { waitUntil: "networkidle" })
  await expect(city).toBeVisible({ timeout: 1500 })
  await city.click()
  await expect(page.getByRole("link", { name: "Open Flatbush preview" })).toBeVisible()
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
    if (response.url().includes("/nyc/flatbush/") && response.ok()) tiles.push(response.url())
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
  await page.route("**/flatbush/catalog.json", (route) => route.abort())
  await city.click()
  await expect(page.locator(".map-dimension")).toContainText("3D unavailable")
  await expect(city).toHaveAttribute("aria-pressed", "false")
  await expect(page.locator(".pin")).toBeVisible()
})
