import { test, expect } from "@playwright/test"

test("local vector tiles support building selection and evidence popups", async ({ page }) => {
  test.skip(!process.env.VECTOR_MAP, "Requires the vector map release")
  await page.setViewportSize({ width: 1440, height: 850 })
  const external: string[] = []
  const errors: string[] = []
  const ranges: number[] = []
  page.on("pageerror", (e) => errors.push(e.message))
  page.on("request", (req) => {
    if (
      /^https?:/.test(req.url()) &&
      new URL(req.url()).origin !== new URL(page.url()).origin &&
      !req.isNavigationRequest()
    )
      external.push(req.url())
  })
  page.on("response", (r) => {
    if (r.url().includes("/v1/map/")) ranges.push(r.status())
  })
  await page.goto("/?map=vector", { waitUntil: "networkidle" })
  await expect(page.locator(".maplibregl-canvas")).toBeVisible()
  await expect(page.locator(".pin")).toBeVisible()
  await expect(async () => {
    await page.mouse.click(945, 476)
    await expect(page.locator(".building-choices")).toContainText("2029272", { timeout: 1000 })
  }).toPass({ timeout: 12000 })
  await page.locator(".maplibregl-popup-close-button").click()
  await page.mouse.click(907, 429)
  await expect(page.locator(".maplibregl-popup-content")).toContainText("→")
  await page.locator("#center").click()
  await expect(page.locator(".maplibregl-popup")).toHaveCount(0)
  await expect(page.locator("#notice")).toBeHidden()
  expect(ranges.length).toBeGreaterThan(1)
  expect(ranges.every((status) => status === 206)).toBe(true)
  expect(errors).toEqual([])
  expect(external).toEqual([])
})
