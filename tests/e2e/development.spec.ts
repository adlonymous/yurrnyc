import { expect, test } from "@playwright/test"

test.beforeEach(() => test.skip(!process.env.DEVELOPMENT))
test("center lots are usable while an edge tile is pending", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const delayed = page.waitForRequest("**/development/4063_-7397.bin")
  await page.route("**/development/4063_-7397.bin", async (route) => {
    await gate
    await route.continue()
  })
  try {
    await page.goto("/development#view=40.64066,-73.96163,16&overlays=", {
      waitUntil: "domcontentloaded",
    })
    await delayed
    const map = page.locator("#map")
    const box = (await map.boundingBox())!
    await expect(async () => {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      await expect(page.locator(".lot-popup")).toContainText("1725 DORCHESTER", { timeout: 250 })
    }).toPass({ timeout: 2500 })
  } finally {
    release()
  }
  await expect(page.locator("#development-status")).toContainText("PLUTO")
  await expect(page.locator("#analysis-lot option")).toHaveCount(0)
})
for (const [width, query] of [
  [375, ""],
  [1080, "?map=vector&mode=3d"],
] as const) {
  test(`compare Dorchester Road tax lots at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(`/development${query}#view=40.64066,-73.96163,18&overlays=`, {
      waitUntil: "networkidle",
    })
    await expect(page.locator("#development-status")).toContainText("PLUTO")
    if (query) await expect(page.locator(".vector-credit")).toContainText("Tiltshift")
    const box = (await page.locator("#map").boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expect(page.locator(".lot-popup")).toContainText("24 homes")
    await page.getByRole("button", { name: "Analyze lot" }).click()
    await expect(page.locator(".lot-popup")).toHaveCount(0)
    await expect(page.locator("#analysis-panel textarea")).toHaveCount(0)
    await expect(page.locator("#scenario-result")).toBeHidden()
    await page.getByText("Floor area calculator").click()
    await expect(page.locator("#scenario-result")).toContainText("21,688")
    await page.getByText("Pin to compare").click()
    await page.locator("#analysis-lot").selectOption("3051600039")
    await expect(page.locator("#analysis-results tr").nth(1).locator("td")).toHaveText(["24", "2"])
    await expect(page.locator("#analysis-chart")).toBeHidden()
    await page.locator("#analysis-years summary").click()
    await expect(page.locator("#analysis-chart .era-bar")).toHaveCount(5)
    await page.locator("#analysis-sources summary").click()
    await expect(page.locator("#lot-links a")).toHaveCount(2)
    await page.locator("#close-analysis").click()
    await page.locator("#development-lens").selectOption("zoning")
    await page.locator("#workspace-explore").click()
    await expect(page.locator("#development-tools")).toBeHidden()
    await page.locator("#toggle-analysis").click()
    await expect(page.locator("#analysis-results tr").nth(1).locator("td")).toHaveText(["24", "2"])
    await page.locator("#workspace-development").click()
    await expect(page.locator("#development-lens")).toHaveValue("zoning")
    if (query) {
      await expect(page.locator(".vector-credit")).toContainText("Tiltshift")
      await page.locator("#flat-view").click()
      await expect(page.locator(".vector-credit")).not.toContainText("Tiltshift")
      await page.locator("#city-view").click()
      await expect(page.locator(".vector-credit")).toContainText("Tiltshift")
      await expect(page.locator("#analysis-results tr").nth(1).locator("td")).toHaveText([
        "24",
        "2",
      ])
    }
    expect(await page.evaluate(() => document.body.scrollWidth)).toBe(width)
  })
}
test("workspace switches preserve Explore layers and a verified address", async ({ page }) => {
  await page.goto("/map#view=40.64066,-73.96163,17&overlays=hospitals&market=twoBed", {
    waitUntil: "networkidle",
  })
  await page.locator("#workspace-development").click()
  await expect(page).toHaveURL(/development.*view=40.64066/)
  await page.locator("#workspace-explore").click()
  await expect(page).toHaveURL(/overlays=hospitals.*market=twoBed/)
  const field = page.getByLabel("Street address and borough")
  await field.fill("1911 Albemarle Road, Brooklyn")
  await field.press("Enter")
  await expect(page.locator("#lot-summary")).toContainText("84 homes", { timeout: 15000 })
  await page.locator("#workspace-development").click()
  await page.locator("#toggle-analysis").click()
  await expect(page.locator("#analysis-lot")).toHaveValue("3051000080")
  await page.locator("#close-analysis").click()
  await expect(page.locator("#identity")).toContainText("3117134")
})
