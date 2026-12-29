import { test, expect } from "@playwright/test"

test("investigation failures distinguish access, limits and empty upstream errors", async ({
  page,
}) => {
  let code = 403
  await page.route("**/v1/investigations", (route) => route.fulfill({ status: code, body: "" }))
  await page.goto("/")
  const field = page.getByLabel("Street address and borough")
  await field.fill("383 E 17th STREET, BROOKLYN")
  for (const [status, message] of [
    [403, "sign in"],
    [429, "Wait a minute"],
    [503, "503"],
  ] as const) {
    code = status
    await field.press("Enter")
    await expect(page).toHaveURL(/\/map(?:#|$)/)
    await expect(page.locator("#status")).toContainText(message, { timeout: 2500 })
  }
})

test("address suggestions distinguish empty results, rate limits and failed requests", async ({
  page,
}) => {
  await page.route("**/v1/addresses?*", (route) => {
    const q = new URL(route.request().url()).searchParams.get("q")
    if (q === "NONE") return route.fulfill({ json: { candidates: [] } })
    return route.fulfill({ status: q === "LIMIT" ? 429 : 503 })
  })
  await page.goto("/")
  const field = page.getByLabel("Street address and borough")
  const status = page.locator("#address-status")
  await field.fill("none")
  await expect(status).toContainText("No matches")
  await field.fill("limit")
  await expect(status).toContainText("Wait a minute")
  await field.fill("bad")
  await expect(status).toContainText("Suggestions unavailable")
  await field.press("Escape")
  await expect(status).toBeEmpty()
})

test("explorer keeps address and snapshot pins across radius changes and pages", async ({
  page,
}) => {
  const requests: {
    area: { origin: { addressVersion?: string }; radiusMeters?: number }
    snapshotId?: string
    cursor?: string
  }[] = []
  const external: string[] = []
  await page.route("**/v1/investigations", async (route) => {
    const body = route.request().postDataJSON()
    requests.push(body)
    if (body.area.origin.address === "MISSING") {
      await route.fulfill({ status: 404, json: { error: "No exact NYC address match" } })
      return
    }
    const origin = { address: "2860 GRAND CONC, BRONX", addressPointId: "1", addressVersion: "abc" }
    const location = { latitude: 40.870331, longitude: -73.890127 }
    const service = body.capability === "service_requests"
    const evidence = service
      ? [
          {
            location,
            sourceId: body.cursor ? "2" : "1",
            topic: "noise",
            agency: "DEP",
            createdAt:
              body.cursor || body.period.fromInclusive === "2026-11-01"
                ? "2026-11-12"
                : "2026-10-01",
            complaintType: "Noise",
            status: "Open",
            distanceMeters: body.cursor ? 20 : 0,
          },
        ]
      : []
    await route.fulfill({
      json: {
        resolution: { ...origin, bin: "2017170", zip: "10458", location },
        queryId: `${body.capability}:${body.area.radiusMeters}:${body.period.fromInclusive}`,
        query: { ...body, area: { ...body.area, origin }, snapshotId: body.capability },
        evidence,
        total: service ? 2 : 0,
        summary: { complaints: 0, violations: 0, openViolations: 0 },
        warnings: [],
        nextCursor: service && !body.cursor ? "second" : null,
      },
    })
  })
  page.on("request", (r) => {
    if (new URL(r.url()).origin !== new URL(page.url()).origin && !r.isNavigationRequest())
      external.push(r.url())
  })
  await page.goto("/")
  await page.getByLabel("Street address and borough").fill("2860 Grand Concourse, Bronx")
  await page.getByLabel("Search address").click()
  await expect(page.locator("h1")).toHaveText("2860 Grand Concourse")
  await expect(page.locator("#layers .bullet")).toHaveText(["N", "P", "S", "T", "R"])
  await expect(page.locator("#layers input:checked")).toHaveCount(0)
  await expect(page.locator(".radius-label,.report-count")).toHaveCount(0)
  await page.getByLabel("Show Noise").check()
  await expect(page.locator(".radius-label")).toHaveText("250 m")
  await expect(page.locator(".report-count")).toHaveText("2")
  await expect(page.locator(".leaflet-overlay-pane path")).toHaveCount(1)
  expect(
    await page
      .locator(".leaflet-overlay-pane svg")
      .evaluate((svg) => svg.getBoundingClientRect().width),
  ).toBeGreaterThan(300)
  await page.getByRole("button", { name: /Noise/ }).click()
  await expect(page.locator("#heading .bullet")).toHaveText("N")
  await expect(page.getByRole("dialog")).toContainText("ID 2")
  await expect(page.locator(".record-list>div").first()).toContainText("ID 2")
  await page.getByRole("button", { name: "Oct 2026: 1 record" }).click()
  await expect(page.locator(".record-list")).toContainText("ID 1")
  await expect(page.locator(".record-list")).not.toContainText("ID 2")
  await page.getByRole("button", { name: "Dec 2025: 0 records" }).click()
  await expect(page.locator(".record-list")).toContainText("No matching records")
  await page.getByRole("button", { name: "All months" }).click()
  await page.getByLabel("Record order").selectOption("near")
  await expect(page.locator(".record-list>div").first()).toContainText("ID 1")
  await page.getByRole("button", { name: "Show on map" }).first().click()
  await expect(page.locator(".leaflet-popup")).toContainText("ID 1")
  await page.getByRole("button", { name: "Recenter map" }).click()
  await page.getByRole("button", { name: "Hide all" }).click()
  await expect(page.locator(".radius-label,.report-count")).toHaveCount(0)
  await expect(page.locator("#layers input:checked")).toHaveCount(0)
  await page.getByRole("button", { name: "Show all" }).click()
  await expect(page.locator("#layers input:checked")).toHaveCount(5)
  await page.getByLabel("Show Noise").uncheck()
  await page.getByRole("button", { name: "Ask YurrNYC" }).click()
  await page.getByText("When was the latest noise report?").click()
  await expect(page.getByRole("log")).toContainText(
    "2 noise requests. Most recent date: 2026-11-12",
  )
  await page.getByLabel("Ask about this address").fill("What about November within 100 m?")
  await page.getByLabel("Send question").click()
  await expect(page.locator("#context")).toContainText("100 m · Nov 2026")
  await expect(page.locator(".radius-label")).toHaveText("100 m")
  await page
    .getByRole("button", { name: /View evidence/ })
    .first()
    .click()
  await expect(page.getByRole("dialog")).toContainText("ID 1")
  await expect(page.getByRole("dialog")).toContainText("ID 2")
  await expect(page.locator("#context")).toContainText("250 m · Dec 2025")
  await page.keyboard.press("Escape")
  await page.getByRole("button", { name: "Overview" }).click()
  await expect(page.getByLabel("Show Noise")).not.toBeChecked()
  await page.getByText("500 m", { exact: true }).first().click()
  await expect(page.getByLabel("Show Noise")).not.toBeChecked()
  await expect(page.locator("#panel")).toBeVisible()
  expect(
    requests.some(
      (r) =>
        r.area.radiusMeters === 500 &&
        r.area.origin.addressVersion === "abc" &&
        r.snapshotId === "service_requests" &&
        !r.cursor,
    ),
  ).toBe(true)
  await page.setViewportSize({ width: 375, height: 800 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await page.getByRole("combobox", { name: "Street address and borough" }).fill("missing")
  await page.getByRole("button", { name: "Search address" }).click()
  await expect(page.locator("#status")).toContainText("No exact NYC address match")
  await expect(page.locator(".pin")).toHaveCount(0)
  expect(external).toEqual([])
})
