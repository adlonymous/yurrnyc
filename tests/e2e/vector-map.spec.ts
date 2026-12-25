import { test, expect } from "@playwright/test"

test("fast zoom out keeps the Bronx streets visible while new tiles are pending", async ({
  page,
}) => {
  test.skip(!process.env.VECTOR_MAP, "Requires the vector map release")
  await page.setViewportSize({ width: 1440, height: 850 })
  await page.goto("/?map=vector#view=40.870331,-73.890127,15", { waitUntil: "networkidle" })
  const canvas = page.locator(".maplibregl-canvas")
  await expect(canvas).toBeVisible()
  const box = (await canvas.boundingBox())!
  let release!: () => void
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  let pending = 0
  await page.route("**/v1/map/**", async (route) => {
    pending++
    await hold
    await route.continue()
  })
  try {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 100)
    await expect.poll(() => pending).toBeGreaterThan(0)
    await page.evaluate(async () => {
      for (let i = 0; i < 10; i++) await new Promise(requestAnimationFrame)
    })
    // At minimum zoom this strip is inland, beyond the original viewport.
    const image = await page.screenshot({
      clip: {
        x: box.x + box.width / 2 + 95,
        y: box.y + box.height / 2 - 80,
        width: 85,
        height: 160,
      },
    })
    const pixels = await page.evaluate(async (encoded) => {
      const bitmap = await createImageBitmap(
        await (await fetch(`data:image/png;base64,${encoded}`)).blob(),
      )
      const canvas = document.createElement("canvas")
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const ctx = canvas.getContext("2d")!
      ctx.drawImage(bitmap, 0, 0)
      const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height)
      let blue = 0,
        streets = 0
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 2]! - data[i]! > 50) blue++
        if (data[i]! >= 249 && data[i + 1]! >= 249 && data[i + 2]! >= 249) streets++
      }
      return { blue, streets }
    }, image.toString("base64"))
    expect(pixels.blue).toBeLessThan(150)
    expect(pixels.streets).toBeGreaterThan(50)
  } finally {
    release()
  }
})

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
  await page.getByLabel("Street address and borough").fill("2860 Grand Concourse, Bronx")
  await page.getByLabel("Search address").click()
  await expect(page.locator(".maplibregl-canvas")).toBeVisible()
  await expect(page.locator(".pin")).toBeVisible()
  await expect(page.locator(".radius-label")).toHaveCount(0)
  await expect(page.locator("#layers input:checked")).toHaveCount(0)
  await expect(async () => {
    await page.mouse.click(945, 476)
    await expect(page.locator(".building-choices")).toContainText("2029272", { timeout: 1000 })
  }).toPass({ timeout: 12000 })
  await page.locator(".maplibregl-popup-close-button").click()
  await page.getByRole("button", { name: "Show all", exact: true }).click()
  await expect(page.locator(".radius-label")).toHaveText("250 m")
  await expect(async () => {
    await page.mouse.click(1000, 359)
    await expect(page.locator(".maplibregl-popup-content")).toContainText("records in this group", {
      timeout: 800,
    })
  }).toPass({ timeout: 5000 })
  await page.locator("#center").click()
  await expect(page.locator(".maplibregl-popup")).toHaveCount(0)
  await expect(page.locator("#notice")).toBeHidden()
  expect(ranges.length).toBeGreaterThan(1)
  expect(ranges.every((status) => status === 206)).toBe(true)
  expect(errors).toEqual([])
  expect(external).toEqual([])
})
