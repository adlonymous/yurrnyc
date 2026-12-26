import { test, expect } from "@playwright/test"

test.beforeEach(() => test.skip(!process.env.MOBILITY))
test("street work stays at the reported site while the NYPD axis retains its own evidence", async ({
  page,
}) => {
  await page.setViewportSize({ width: 960, height: 740 })
  await page.goto("/#view=40.627345,-73.952805,17&overlays=incidents,roadwork&offense=BURGLARY", {
    waitUntil: "networkidle",
  })
  await expect(page.locator("#heat-note")).toContainText("BURGLARY")
  await expect(page.locator("#heat-pair")).toBeHidden()
  const map = (await page.locator("#map").boundingBox())!
  await page.mouse.click(map.x + map.width / 2, map.y + map.height / 2)
  await expect(page.locator(".city-popup")).toContainText("Approximate DOT street match")
  await page.locator(".leaflet-popup-close-button").click()
  await page.goto("/#view=40.734,-73.977,14&overlays=incidents&offense=BURGLARY")
  await page.reload({ waitUntil: "networkidle" })
  await expect(page.locator("#heat-note")).toContainText("BURGLARY")
  await page.mouse.click(map.x + map.width / 2, map.y + map.height / 2)
  await page.getByRole("button", { name: /contributing/ }).click()
  await expect(page.locator(".city-popup")).toContainText("BURGLARY · Reported")
})
test("offense and schedule survive a reload without taking court or lane selections", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 812 })
  await page.goto("/#view=40.74106,-73.98963,16&overlays=")
  await page.locator("#open-picker").click()
  const conditions = page.locator("#city-options h3").filter({ hasText: "Neighborhood conditions" })
  const reports = conditions
    .locator("+ .city-layer-grid")
    .getByRole("button", { name: "Crime reports" })
  await expect(reports).toHaveAttribute("aria-pressed", "false")
  await expect(page.locator("#city-options h3").last()).toHaveText("Advanced filters")
  await expect(page.locator("#city-options h3:last-of-type + label select")).toHaveAccessibleName(
    "Offense category",
  )
  await page.getByLabel("Offense category").selectOption("BURGLARY")
  await expect(reports).toHaveAttribute("aria-pressed", "true")
  for (const name of [
    "Basketball",
    "Tennis",
    "Protected bike lanes",
    "Bus frequency",
    "Street & sidewalk",
  ]) {
    await page.getByRole("button", { name, exact: true }).click()
  }
  await page.getByLabel(/Schedule sample/).selectOption("2")
  await page.keyboard.press("Escape")
  await expect(page).toHaveURL(/offense=BURGLARY/)
  await expect(page).toHaveURL(/schedule=2/)
  await page.reload({ waitUntil: "networkidle" })
  await expect(page.locator("#heat-note")).toContainText("BURGLARY")
  await expect(page.locator("#layer-count")).toHaveText("6")
  await expect(page.locator("#mobility-status")).toContainText("Sat Dec 19")
  await page.locator("#open-picker").click()
  await expect(page.getByLabel("Offense category")).toHaveValue("BURGLARY")
  await page.locator("#clear-layers").click()
  await expect(page).not.toHaveURL(/offense=|schedule=/)
})

for (const vector of [false, true])
  test(`inspect DOT, GTFS, GBFS and court evidence on ${vector ? "MapLibre" : "Leaflet"}`, async ({
    page,
  }) => {
    test.setTimeout(90000)
    test.skip(vector && !process.env.VECTOR_MAP)
    await page.setViewportSize({ width: 850, height: 720 })
    await page.route("**/v1/map/citi-bike", (route) =>
      route.fulfill({
        json: {
          data: {
            stations: [
              {
                station_id: "023cf549-bd85-4f9a-abd8-70ba29d7e86b",
                is_installed: 1,
                is_renting: 1,
                is_returning: 1,
                last_reported: Math.floor(Date.now() / 1000),
                num_bikes_available: 5,
                num_docks_available: 7,
              },
            ],
          },
        },
      }),
    )
    for (const [id, center, expected] of [
      ["basketball", "40.5195274,-74.1862863", "Basketball court"],
      ["bikeLanes", "40.731451,-73.982485", "Protected"],
      ["meterZones", "40.707649,-74.008276", "Commercial"],
      ["busLanes", "40.674453,-73.969832", "Bus Lane"],
      ["citiBike", "40.851788,-73.916418", "7 open docks"],
      ["busFrequency", "40.686974,-73.990228", "B65"],
      ["trainFrequency", "40.884667,-73.90087", "scheduled departures"],
    ] as const) {
      await page.goto(`/${vector ? "?map=vector" : ""}#view=${center},17&overlays=${id}`, {
        waitUntil: "networkidle",
      })
      const map = (await page.locator("#map").boundingBox())!
      await expect(async () => {
        await page.mouse.click(map.x + map.width / 2, map.y + map.height / 2)
        await expect(page.locator(".transport-popup")).toContainText(expected, { timeout: 700 })
      }).toPass({ timeout: 5500 })
      await page.goto("about:blank")
    }
  })
