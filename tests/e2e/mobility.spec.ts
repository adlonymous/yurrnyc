import { test, expect } from "@playwright/test"

test.beforeEach(() => test.skip(!process.env.MOBILITY))
test("layer help stays inside the picker without selecting overlays", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 720 })
  await page.goto("/#view=40.74106,-73.98963,16&overlays=")
  await page.locator("#open-picker").click()
  await expect(page.locator("#city-options p")).toHaveCount(0)
  for (const name of [
    "Subway",
    "Bus",
    "Bike",
    "Parking",
    "Parks & facilities",
    "Housing market",
    "Crime reports",
  ]) {
    const button = page.getByRole("button", { name: `About ${name}`, exact: true })
    await button.click()
    const tip = page.getByRole("tooltip")
    await expect(tip).toBeInViewport({ ratio: 1 })
    await expect(page.locator("#city-options [aria-pressed=true]")).toHaveCount(0)
    await page.keyboard.press("Escape")
    await expect(tip).toHaveCount(0)
  }
})
test("Beverley Rd lists three scheduled Q trains in each direction", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 812 })
  await page.clock.setFixedTime(new Date("2026-12-26T06:25:00Z"))
  await page.goto("/#view=40.644031,-73.964492,17&overlays=transit", { waitUntil: "networkidle" })
  const map = (await page.locator("#map").boundingBox())!
  await page.mouse.click(map.x + map.width / 2, map.y + map.height / 2)
  const popup = page.locator(".subway-popup")
  await expect(popup.locator(".station-head")).toContainText("Beverley Rd")
  await expect(popup.locator(".station-routes")).toHaveText("Q")
  for (const destination of ["Coney Island", "96 St"]) {
    await expect(
      popup.locator(".station-direction").filter({ hasText: destination }).locator("time"),
    ).toHaveCount(3)
  }
  await expect(popup.getByRole("link", { name: /MTA station 45/ })).toBeInViewport()
})
test("street work stays at the reported site while the NYPD axis retains its own evidence", async ({
  page,
}) => {
  await page.setViewportSize({ width: 960, height: 740 })
  const layers = new Set<string>()
  page.on("request", (request) => {
    const layer = new URL(request.url()).pathname.match(
      /\/layers\/(construction|roadwork|street_conditions)\//,
    )?.[1]
    if (layer) layers.add(layer)
  })
  await page.goto("/#view=40.627345,-73.952805,17&overlays=incidents,roadwork&offense=BURGLARY", {
    waitUntil: "networkidle",
  })
  await expect(page.locator("#heat-note")).toContainText("BURGLARY")
  await expect(page.locator("#heat-pair")).toBeHidden()
  expect([...layers].sort()).toEqual(["construction", "roadwork", "street_conditions"])
  await expect(page.locator("#layer-count")).toHaveText("2")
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
test("offense, transit and court choices survive a reload", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 812 })
  await page.goto("/#view=40.74106,-73.98963,16&overlays=")
  await page.locator("#open-picker").click()
  const conditions = page.locator("#city-options h3").filter({ hasText: "Neighborhood conditions" })
  const reports = conditions
    .locator("+ .city-layer-grid")
    .getByRole("button", { name: "Crime reports", exact: true })
  await expect(reports).toHaveAttribute("aria-pressed", "false")
  const parks = page.getByRole("button", { name: "Parks & facilities", exact: true })
  await expect(page.getByLabel("Offense category")).toBeHidden()
  await expect(page.locator("#park-options")).toBeHidden()
  await reports.click()
  await expect(page.getByLabel("Offense category")).toBeVisible()
  await reports.click()
  await expect(page.getByLabel("Offense category")).toBeHidden()
  await reports.click()
  await page.getByLabel("Offense category").selectOption("BURGLARY")
  await expect(reports).toHaveAttribute("aria-pressed", "true")
  const streets = conditions
    .locator("+ .city-layer-grid")
    .getByRole("button", { name: "Streets & construction", exact: true })
  const info = page.getByRole("button", { name: "About Streets & construction" })
  const tip = page.locator("#street_conditions-info-tip")
  await expect(tip).toBeHidden()
  await info.click()
  await expect(tip).toBeVisible()
  await expect(streets).toHaveAttribute("aria-pressed", "false")
  await page.keyboard.press("Escape")
  await expect(tip).toBeHidden()
  await streets.click()
  await expect(
    page.getByRole("button", { name: /^(Street work|Street & sidewalk|Construction permits)$/ }),
  ).toHaveCount(0)
  await parks.press("Enter")
  const allParks = page.getByRole("checkbox", { name: "All parks & facilities" })
  await expect(allParks).toBeChecked()
  await expect(page.locator("#park-options input")).toHaveCount(18)
  await page.getByRole("checkbox", { name: "Soccer" }).check()
  await page.getByRole("checkbox", { name: "Handball" }).check()
  await expect(page.locator("#park-options summary")).toHaveText("Handball, Soccer")
  await allParks.check()
  await page.getByRole("checkbox", { name: "Basketball" }).check()
  await page.getByRole("checkbox", { name: "Tennis" }).check()
  await expect(allParks).not.toBeChecked()
  await expect(page.locator("#park-options summary")).toHaveText("Basketball, Tennis")
  for (const name of ["Bike", "Bus"]) {
    await page.getByRole("button", { name, exact: true }).click()
  }
  await expect(page.getByLabel(/Schedule sample/)).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(page).toHaveURL(/offense=BURGLARY/)
  await page.reload({ waitUntil: "networkidle" })
  await expect(page.locator("#heat-note")).toContainText("BURGLARY")
  await expect(page.locator("#layer-count")).toHaveText("5")
  await expect(page.locator("#mobility-status")).toContainText("Citi Bike")
  await page.locator("#open-picker").click()
  await expect(page.getByLabel("Offense category")).toHaveValue("BURGLARY")
  await expect(parks).toHaveAttribute("aria-pressed", "true")
  await page.locator("#park-options summary").click()
  await expect(page.locator("#park-options input:checked")).toHaveCount(2)
  await parks.click()
  await expect(page.locator("#park-options")).toBeHidden()
  await expect(page).not.toHaveURL(/basketball|tennis/)
  await expect(streets).toHaveAttribute("aria-pressed", "true")
  await page.locator("#clear-layers").click()
  await expect(page.getByLabel("Offense category")).toBeHidden()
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
                last_reported: Date.parse("2026-12-15T13:00:00Z") / 1000,
                num_bikes_available: 5,
                num_docks_available: 7,
              },
            ],
          },
        },
      }),
    )
    await page.clock.setFixedTime(new Date("2026-12-15T13:00:00Z"))
    for (const [id, center, expected] of [
      ["basketball", "40.5195274,-74.1862863", "Basketball court"],
      ["flagFootball", "40.8574323,-73.9244596", "Flag football field"],
      ["bikeLanes", "40.731451,-73.982485", "Protected"],
      ["bikeLanes", "40.678162,-73.996129", "Painted bike lane"],
      // The sign sits above the metered line. Tap farther along the same curb for rates.
      ["meterZones", "40.707649,-74.008276", "PS-43D"],
      ["meterZones", "40.707439,-74.008477", "Commercial"],
      ["parking", "40.703414,-74.008287", "ParkNYC 100033"],
      ["bus", "40.674453,-73.969832", "Bus Lane"],
      ["bikeLanes", "40.851788,-73.916418", "7 open docks"],
      ["bus", "40.686974,-73.990228", "B65"],
      ["transit", "40.650527,-73.962982", "Subway station"],
      ["transit", "40.649458,-73.9633573", "Subway entrance"],
    ] as const) {
      await page.goto(`/${vector ? "?map=vector" : ""}#view=${center},17&overlays=${id}`, {
        waitUntil: "networkidle",
      })
      const map = (await page.locator("#map").boundingBox())!
      if (id === "parking" || id === "meterZones") {
        await expect(page.locator(".lane-key span")).toHaveText(["Parking sign", "Metered curb"])
        await expect(page.locator("#layer-count")).toHaveText("1")
      }
      if (id === "bus") await expect(page.locator(".lane-key")).toContainText("Dedicated bus lane")
      if (id === "bikeLanes")
        await expect(page.locator(".lane-key span")).toHaveText([
          "Protected bike lane",
          "Painted bike lane",
        ])
      await expect(async () => {
        await page.mouse.click(map.x + map.width / 2, map.y + map.height / 2)
        await expect(page.locator(".transport-popup")).toContainText(expected, { timeout: 700 })
      }).toPass({ timeout: 5500 })
      if (expected === "ParkNYC 100033") {
        await expect(page.locator("parking-status")).toHaveText("Commercial vehicles only now")
        const rules = page.locator(".meter-curb .curb-rule")
        await expect(rules).toHaveCount(2)
        await expect(rules.first()).toContainText("All vehicles")
        await expect(rules.first()).toContainText("$5.50")
        await expect(rules.last()).toContainText("Commercial only")
        await expect(rules.last()).toContainText("$7.00")
        await expect(rules.last()).toContainText("3 hrs $30.00")
      }
      if (id === "transit" || expected === "B65")
        await expect(page.locator(".departures time").first()).toHaveText(/8:\d\d AM/)
      if (expected === "B65") {
        const stop = page.locator(".bus-popup")
        await expect(stop.locator(".station-head")).toHaveText("Smith St / Bergen St")
        await expect(stop.locator(".station-routes span")).toHaveText(["B57", "B65"])
        await expect(
          stop.locator(".station-direction").filter({ hasText: "Maspeth" }).locator("time"),
        ).toHaveCount(3)
        await expect(stop.getByRole("link", { name: /MTA stop 306034/ })).toBeVisible()
      }
      await page.goto("about:blank")
    }
  })
