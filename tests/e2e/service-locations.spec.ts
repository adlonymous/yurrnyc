import { expect, test } from "@playwright/test"

test.beforeEach(() => test.skip(!process.env.SERVICE_LOCATIONS))

for (const [mode, query] of [
  ["Leaflet", ""],
  ["MapLibre", "?map=vector"],
  ["3D", "?map=vector&mode=3d"],
] as const) {
  test(`${mode} groups hospital and ER listings without duplicate pins`, async ({ page }) => {
    await page.setViewportSize({ width: mode === "Leaflet" ? 390 : 980, height: 800 })
    await page.goto(`/map${query}#view=40.700535,-73.941711,17&overlays=hospitals,emergency`, {
      waitUntil: "networkidle",
    })
    if (mode === "3D") await expect(page.locator(".vector-credit")).toContainText("Tiltshift")
    await expect(page.locator("#layer-count")).toHaveText("1")
    const box = (await page.locator("#map").boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    const popup = page.locator(".service-popup")
    await expect(popup.locator("b")).toHaveText("Woodhull Medical & Mental Health Center")
    await expect(popup).toContainText("760 Broadway")
    await expect(popup).toContainText("Emergency department listed")
    await expect(popup.getByText("NYS certification")).toHaveAttribute("href", /2g9y-7kqm/)
  })
}

test("legacy ER links retain standalone sites in the combined layer", async ({ page }) => {
  await page.goto("/map#view=40.61514,-74.02283,18&overlays=emergency", {
    waitUntil: "networkidle",
  })
  const box = (await page.locator("#map").boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(page.locator(".service-popup")).toContainText("Maimonides Health Bay Ridge")
  await page.locator("#open-picker").click()
  await expect(page.getByRole("button", { name: "Hospitals & ERs", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  )
  await expect(
    page.getByRole("button", { name: "Emergency departments", exact: true }),
  ).toHaveCount(0)
})

test("facility toggles are opt-in and persist across reload", async ({ page }) => {
  let requests = 0
  page.on("request", (r) => {
    if (r.url().endsWith("/nyc/services.json")) requests++
  })
  await page.goto("/map#view=40.72038,-74.00707,18&overlays=", { waitUntil: "networkidle" })
  expect(requests).toBe(0)
  await page.locator("#open-picker").click()
  for (const name of ["Police stations", "Fire stations", "Clinics"])
    await page.getByRole("button", { name, exact: true }).click()
  await page.locator("#close-picker").click()
  await expect(page).toHaveURL(/precincts.*firehouses.*clinics/)
  await page.reload({ waitUntil: "networkidle" })
  await expect(page.locator("#layer-count")).toHaveText("3")
  const box = (await page.locator("#map").boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(page.locator(".service-popup")).toContainText("1st Precinct")
  await expect(page.locator(".service-popup a[href^='tel:']")).toHaveText("212-334-0611")
})
