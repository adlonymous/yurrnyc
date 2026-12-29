import { test, expect } from "@playwright/test"

for (const renderer of ["leaflet", "vector"]) {
  test(`Rodent tax lot history follows the selected period in ${renderer}`, async ({ page }) => {
    test.skip(!process.env.CITYWIDE || (renderer === "vector" && !process.env.VECTOR_MAP))
    await page.setViewportSize({ width: 780, height: 820 })
    await page.goto(
      `/${renderer === "vector" ? "?map=vector" : ""}#view=40.648216,-73.962187,17&overlays=rodents`,
      { waitUntil: "networkidle" },
    )
    await expect(page.locator("#inspection-status")).toContainText("Latest visit by tax lot")
    const map = page.locator("#map")
    const history = map.locator(".inspection-history")
    await map.click()
    await expect(history).toContainText("Tax lot 3050990040 · 6 visits")
    await expect(history.locator(".inspection-visit a").first()).toHaveAttribute(
      "href",
      /p937-wjvj.json.*row-62um_bbhc%7Eg6bx/,
    )
    await page.getByLabel("Date range").selectOption("2026-11-01")
    await expect(history).toHaveCount(0)
    await map.click()
    await expect(history.locator(".inspection-visit")).toHaveCount(1)
    await expect(history).toContainText("Failed for Rat Activity")
  })
}

test("Albemarle overview separates HPD findings from nearby reports", async ({ page }) => {
  test.skip(!process.env.CITYWIDE, "Requires the full local NYC releases")
  await page.setViewportSize({ width: 1360, height: 850 })
  await page.goto("/")
  const search = page.getByLabel("Street address and borough")
  await search.fill("1911 Albemarle Rd Brooklyn")
  await search.press("Enter")
  const summary = page.locator(".renter-summary")
  await expect(page.locator("#district")).toContainText("Flatbush · Brooklyn, NY 11226")
  const places = page.locator("#places")
  await expect(places).toContainText("Church Av293 m")
  await expect(places).toContainText("Beverley Rd425 m")
  await expect(places.locator("summary strong")).toHaveText(["Subway", "Bus stops"])
  await expect(page.locator("#nearby")).not.toContainText("Everyday essentials")
  await expect(page.locator(".radius-label,.report-count")).toHaveCount(0)
  await places.locator("summary").first().click()
  await expect(page.locator(".radius-label")).toHaveText("500 m")
  await expect(places.locator("button")).toHaveCount(3)
  await places.locator("button").first().click()
  await expect(page.locator(".leaflet-popup")).toContainText("Church Av")
  await places.locator("summary").first().click()
  await expect(page.locator(".radius-label")).toHaveCount(0)
  await expect(page.locator(".leaflet-popup")).toHaveCount(0)
  await page.getByLabel("Show Noise").check()
  await expect(page.locator(".radius-label")).toHaveText("250 m")
  await page.locator(".report-count").first().click()
  await expect(page.locator(".leaflet-popup")).toContainText("Noise")
  await page.getByLabel("Show Noise").uncheck()
  await expect(page.locator(".radius-label,.report-count")).toHaveCount(0)
  await expect(summary.getByRole("button", { name: /Pests.*2 months.*5 records/ })).toBeVisible()
  await expect(summary.getByRole("button", { name: /Water leaks.*4 records/ })).toBeVisible()
  await summary.getByRole("button", { name: /Pests/ }).click()
  const details = page.locator("#details")
  await expect(details).toContainText("5 reported problems across 4 complaints")
  await expect(details.locator(".hpd-filing")).toHaveCount(4)
  await details.getByRole("button", { name: /Apr 2026: 3 records/ }).click()
  await expect(details.locator(".hpd-filing")).toHaveCount(2)
  await details.locator("summary").filter({ hasText: "Apr 16" }).click()
  await expect(details.getByRole("link", { name: /Problem #28582877/ })).toHaveAttribute(
    "href",
    "https://data.cityofnewyork.us/resource/ygpa-z7cr.json?problem_id=28582877",
  )
  await expect(details.getByRole("link", { name: /Complaint #14677319/ })).toBeVisible()
  if (process.env.HPD_OUTCOMES) {
    await expect(details).toContainText("Unable to gain access · May 18, 2026")
    await expect(details).toContainText("Inspected · No violation found · May 6, 2026")
    const roaches = details.locator(".hpd-entry").filter({ hasText: "28582877" })
    await roaches.getByText("HPD’s original wording").click()
    await expect(roaches.getByText(/HPD conducted an inspection/)).toBeVisible()
  }
  await page.keyboard.press("Escape")
  await summary.getByRole("button", { name: /False certification/ }).click()
  await expect(page.locator("#details .record-list > div")).toHaveCount(1)
  await expect(page.locator("#details")).toContainText("18680204")
  await page.keyboard.press("Escape")
  await summary.locator("summary").click()
  await expect(summary.getByRole("button", { name: /Class B.*hazardous/ })).toBeVisible()
  await expect(summary).toContainText("No reports for: hot water")
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320)
})

test("renter summary links severity and repeat reports to the building evidence", async ({
  page,
}) => {
  test.skip(!process.env.CITYWIDE, "Requires the full local NYC releases")
  await page.goto("/?map=vector")
  await page.getByLabel("Street address and borough").fill("2860 Grand Concourse, Bronx")
  await page.getByLabel("Search address").click()
  await expect(page.locator("#lot-summary")).toHaveText(/1929 · About \d+ years old · 25 homes/)
  const panel = page.locator("aside")
  const width = await panel.evaluate((node) => node.clientWidth)
  const pin = page.url()
  await page.getByRole("button", { name: "Expand address details" }).click()
  expect(await panel.evaluate((node) => node.clientWidth)).toBeGreaterThan(width)
  await expect(page.locator("#map")).toBeInViewport()
  const summary = page.locator(".renter-summary")
  const urgent = summary.getByRole("button", { name: /Class C.*immediately hazardous/ })
  await expect(urgent.locator("b")).toHaveText("13")
  await urgent.click()
  await expect(page.locator("#details .record-list > div")).toHaveCount(13)
  await expect(page.locator("#details")).toContainText("Class C violation · Open")
  await page.keyboard.press("Escape")
  await summary.getByRole("button", { name: /Pests.*5 months/ }).click()
  await expect(page.locator("#details .hpd-entry")).toHaveCount(12)
  await page.keyboard.press("Escape")
  await expect(summary).toContainText("treated for pests")
  await page.getByRole("button", { name: "Collapse address details" }).click()
  expect(page.url()).toBe(pin)
  await page.setViewportSize({ width: 320, height: 720 })
  await page.locator("#expand-address").click()
  await expect(summary).toBeInViewport()
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320)
})

test("383 E 17th Street opens its Brooklyn records and replays all pages", async ({ page }) => {
  test.skip(!process.env.CITYWIDE, "Requires the full local NYC releases")
  await page.goto("/")
  const field = page.getByLabel("Street address and borough")
  await field.fill("383 E 17th STREET, BROOKLYN")
  await page.locator("#suggestions button").filter({ hasText: "11226" }).click()
  for (const replay of [false, true]) {
    if (replay) await page.reload()
    await expect(page.locator("#identity")).toContainText("3118784")
    await expect(page).toHaveURL(/point=3157974/)
    await expect(page.locator("#housing .summary-period")).toBeVisible()
    await expect(page.locator("#layers")).not.toContainText(/311:|Inspections:/)
    await expect(page.locator("#status")).toBeEmpty()
  }
})

test("autocomplete suggests citywide numbers, streets and typos and pins the chosen building", async ({
  page,
}) => {
  test.skip(!process.env.CITYWIDE, "Requires the full local NYC releases")
  await page.goto("/?map=vector")
  const field = page.getByLabel("Street address and borough")
  const options = page.locator("#suggestions button")
  await field.fill("1295")
  await expect(options.first()).toContainText("1295 ")
  await field.fill("Amsterdam")
  await expect(options.first()).toContainText("AMSTERDAM")
  await page.setViewportSize({ width: 320, height: 720 })
  for (const value of ["1295 Amsterdam Aven", "1295 Amsterdm"]) {
    await field.fill(value)
    await expect(options.first()).toContainText("1295 AMSTERDAM AVE, MANHATTAN")
  }
  await expect(options.first()).toBeInViewport()
  await field.press("ArrowDown")
  await field.press("Enter")
  await expect(page.locator("#identity")).toContainText("1084093")
  await expect(page).toHaveURL(/point=1050505/)
})

test("building aliases disclose approximate locations and replay without external requests", async ({
  page,
}) => {
  test.skip(!process.env.PAD_MAP, "Requires the citywide PAD and public GeoSearch release")
  const outside: string[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (
      url.protocol.startsWith("http") &&
      url.origin !== new URL(page.url()).origin &&
      request.resourceType() !== "document"
    )
      outside.push(url.host)
  })
  await page.goto("/?map=vector")
  await page.getByLabel("Street address and borough").fill("2860 Grand Concourse, Bronx")
  await page.getByLabel("Search address").click()
  await expect(page.locator("#identity")).toContainText("2017170")
  const search = page.getByLabel("Street address and borough")
  for (const [address, bin] of [
    ["496 East 134 Street, Bronx", "2000011"],
    ["874 Home Street, Bronx", "2127517"],
  ] as const) {
    await search.fill(address)
    await expect(page.locator("#suggestions")).toContainText("Building alias")
    await search.press("Enter")
    await expect(page.locator("#identity")).toContainText(`${bin} · Approximate building location`)
    await expect(page).toHaveURL(/point=9900000000\d+/)
    await page.reload()
    await expect(page.locator("#identity")).toContainText(bin)
  }
  expect(outside).toEqual([])
})

test("citywide renter investigation, local notes, pins and six neighborhood layers", async ({
  page,
}) => {
  test.skip(!process.env.CITYWIDE, "Requires the full local NYC releases")
  test.setTimeout(90000)
  const errors: string[] = []
  page.on("request", (request) => {
    if (request.url().endsWith("/v1/neighborhood") && request.postDataJSON()?.layer === "amenities")
      errors.push("Unexpected amenities query")
  })
  page.on("pageerror", (error) => errors.push(error.message))
  await page.goto(process.env.VECTOR_MAP ? "/?map=vector" : "/")
  await page.getByLabel("Street address and borough").fill("2860 Grand Concourse, Bronx")
  await page.getByLabel("Search address").click()
  if (process.env.VECTOR_MAP) await expect(page.locator(".maplibregl-canvas")).toBeVisible()
  await expect(page.locator("#housing")).toContainText("28", { timeout: 15000 })
  await expect(page.locator("#properties summary").first()).toBeVisible()
  await page.locator("#trends summary").first().click()
  await expect(page.locator("#trends")).toContainText("2023")
  await page.locator("#trends summary").first().click()
  await page.getByRole("button", { name: /Rodent inspections/ }).click()
  await expect(page.locator("#details")).toContainText("rat activity")
  await page.keyboard.press("Escape")
  await page.getByLabel("Show Noise").uncheck()
  for (const section of await page.locator("#nearby details").all()) {
    await section.locator("summary").click()
    await expect(section).toContainText("Retrieved", { timeout: 10000 })
  }
  const url = page.url()
  const params = new URLSearchParams(new URL(url).hash.slice(1))
  expect(params.get("layers")?.split(",")).toHaveLength(6)
  expect(params.has("amenities")).toBe(false)
  await page.locator("#credits").click()
  await expect(page.locator("#coverage")).toBeVisible()
  await page.getByRole("button", { name: "Save address" }).click()
  await page.locator(".shortlist-dialog textarea").first().fill("Private viewing notes")
  await page.keyboard.press("Escape")
  await page.reload()
  await expect(page.locator("#nearby details[open]")).toHaveCount(6, { timeout: 10000 })
  await expect(page.getByLabel("Show Noise")).not.toBeChecked()
  expect(page.url()).toBe(url)
  await page.getByRole("button", { name: "Checklist & notes" }).click()
  await expect(page.locator(".shortlist-dialog textarea").first()).toHaveValue(
    "Private viewing notes",
  )
  await page.keyboard.press("Escape")
  const search = page.getByLabel("Street address and borough")
  await search.fill("1295 Amsterdam")
  await expect(page.locator("#suggestions")).toContainText("MANHATTAN")
  await search.press("ArrowDown")
  await search.press("Enter")
  await expect(page.locator("h1")).toContainText("Amsterdam", { timeout: 15000 })
  await expect(page.locator("#shortlist")).toContainText("Shortlist (1)")
  await page.getByRole("button", { name: "Save address" }).click()
  await expect(page.locator(".shortlist-dialog section")).toHaveCount(2)
  await page.keyboard.press("Escape")
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320)
  expect(errors).toEqual([])
})
