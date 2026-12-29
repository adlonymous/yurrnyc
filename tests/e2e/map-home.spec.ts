import { test, expect } from "@playwright/test"

test("Welcome links to standalone MCP docs with a copyable endpoint", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await page.setViewportSize({ width: 320, height: 650 })
  await page.goto("/")
  const docs = page.getByRole("link", { name: "MCP docs" })
  await expect(docs).toBeInViewport()
  await docs.press("Enter")
  await expect(page).toHaveURL(/\/docs$/)
  await page.reload()
  await expect(page.getByRole("heading", { name: "YurrNYC MCP server" })).toBeVisible()
  await page.getByRole("button", { name: "Copy URL" }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "https://yurrnyc-mcp-staging.adlonymous.workers.dev/mcp",
  )
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320)
  await page.getByRole("link", { name: "Explore the map" }).click()
  await expect(page).toHaveURL(/\/map$/)
  await expect(docs).toBeHidden()
})

test("the root always welcomes visitors and the logo returns home", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("yurrnyc.welcomeSeen", "1"))
  const investigations: string[] = []
  page.on("request", (request) => {
    if (request.url().includes("/v1/investigations")) investigations.push(request.url())
  })
  await page.goto("/")
  await expect(page.locator("#welcome-copy")).toBeVisible()
  await expect(page.locator("#map-compass")).toBeHidden()
  await expect(page.locator("#open-picker")).toBeHidden()
  await page.getByRole("button", { name: "Explore the map" }).press("Enter")
  await expect(page).toHaveURL(/\/map$/)
  await expect(page.locator("#open-picker")).toBeFocused()
  const checkHeader = async () => {
    const logo = (await page.locator("#home").boundingBox())!
    const search = (await page.locator("header form").boundingBox())!
    expect(logo.x).toBeLessThanOrEqual(24)
    expect(search.x).toBeGreaterThan(logo.x + logo.width)
    expect(Math.abs(logo.y + logo.height / 2 - search.y - search.height / 2)).toBeLessThan(1)
    expect(page.viewportSize()!.width - search.x - search.width).toBeLessThanOrEqual(24)
  }
  await checkHeader()
  await expect(page.locator("aside")).toBeHidden()
  await expect(page.getByLabel("Street address and borough")).toHaveValue("")
  await expect(page.locator("#map")).toBeVisible()
  await expect(page.locator(".pin")).toHaveCount(0)
  await expect(page.locator("#welcome-copy")).toBeHidden()
  await expect(page.locator("#market-measure")).toHaveValue("neighborhood")
  await page.getByRole("button", { name: "Layers", exact: true }).click()
  await expect(page.locator("#city-options button[aria-pressed=true]")).toHaveCount(0)
  await page.getByRole("button", { name: "Noise", exact: true }).click()
  await expect(page).toHaveURL(/overlays=noise/)
  await page.getByRole("link", { name: "YurrNYC home" }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.locator("#welcome-copy")).toBeVisible()
  await page.locator("#explore-map").click()
  await expect(page.locator("#layer-picker")).toBeHidden()
  await expect(page.locator("#layer-count")).toHaveText("1")
  await expect(page.locator("#market-measure")).toHaveValue("neighborhood")
  expect(investigations).toEqual([])
  await page.setViewportSize({ width: 320, height: 720 })
  await page.reload()
  await checkHeader()
  await expect(page.locator("#welcome-copy")).toBeHidden()
  await expect(page.getByLabel("Search address")).toBeInViewport()
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320)
})

test("map and welcome routes survive reload, back, forward and legacy links", async ({ page }) => {
  await page.goto("/map")
  await expect(page.locator("#open-picker")).toBeVisible()
  await page.goto("/?first=1")
  await expect(page).toHaveURL(/\/$/)
  await expect(page.locator("#welcome-copy")).toBeVisible()
  await page.locator("#explore-map").click()
  await page.getByRole("button", { name: "Layers", exact: true }).click()
  await page.getByRole("button", { name: "Noise", exact: true }).click()
  await expect(page).toHaveURL(/\/map#.*overlays=noise/)
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.locator("#welcome-copy")).toBeVisible()
  await page.goForward()
  await expect(page).toHaveURL(/\/map#.*overlays=noise/)
  await expect(page.locator("#welcome-copy")).toBeHidden()
  await expect(page.locator("#layer-count")).toHaveText("1")
  await page.goto("/?first=1#view=40.648216,-73.962187,17&overlays=")
  await expect(page).toHaveURL(/\/map#view=/)
  await expect(page.locator("#welcome-copy")).toBeHidden()
  await expect(page.locator("#open-picker")).toBeVisible()
})

test("first visit on mobile fits the address form and shared links bypass welcome", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 650 })
  await page.goto("/#view=40.648216,-73.962187,17&overlays=")
  await expect(page.locator("#open-picker")).toBeVisible()
  await expect(page.locator("#welcome-copy")).toBeHidden()
  await page.goto("/?first=1")
  await expect(page.getByLabel("Street address and borough")).toBeInViewport()
  await expect(page.locator("#explore-map")).toBeInViewport()
  await page.locator("#explore-map").click()
  await expect(page.locator("#open-picker")).toBeVisible()
})

test("city layers follow the viewport and survive investigation, close and reload", async ({
  page,
}) => {
  test.skip(!process.env.CITY_LAYERS, "Requires derived map tiles")
  const errors: string[] = []
  page.on("pageerror", (e) => errors.push(e.message))
  await page.goto("/#view=40.87033,-73.89013,14")
  await page.locator("#open-picker").click()
  for (const name of ["Sanitation", "Illegal parking", "Noise"]) {
    await page.getByRole("button", { name, exact: true }).click()
  }
  await page.keyboard.press("Escape")
  const layer = page.getByLabel("Vertical heatmap")
  await expect(layer).toBeVisible()
  await expect(layer).toHaveValue("noise")
  await expect(page.getByLabel("Displayed heatmap")).toHaveValue("illegal_parking")
  await layer.selectOption("sanitation")
  await expect(page).toHaveURL(/overlays=noise%2Cillegal_parking%2Csanitation/)
  await expect(layer).toBeVisible()
  const field = page.getByLabel("Street address and borough")
  await field.fill("2860 Grand Concourse, Bronx")
  await field.press("Enter")
  await expect(page.locator("#identity")).toContainText("2017170")
  await expect(page.locator("#layer-count")).toHaveText("3")
  await page.getByLabel("Close investigation").click()
  await expect(page.locator("aside")).toBeHidden()
  await page.reload()
  await expect(page.locator("#layer-count")).toHaveText("3")
  await expect(layer).toBeVisible()
  await expect(layer).toHaveValue("sanitation")
  await page.getByLabel("YurrNYC home").click()
  await expect(layer).toBeHidden()
  expect(errors).toEqual([])
})

for (const vector of [false, true]) {
  test(`Blended ranks and separate evidence on ${vector ? "MapLibre" : "Leaflet"}`, async ({
    page,
  }) => {
    test.skip(!process.env.CITY_LAYERS || (vector && !process.env.VECTOR_MAP))
    await page.setViewportSize({ width: vector ? 1060 : 360, height: 710 })
    await page.goto(
      `/${vector ? "?map=vector" : ""}#view=40.663,-73.958,${vector ? 12 : 13}&overlays=noise,sanitation`,
      { waitUntil: "networkidle" },
    )
    await expect(page.locator("#heat-pair canvas")).toBeVisible()
    const bounds = (await page.locator("#map").boundingBox())!
    await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
    const popup = page.locator(".city-popup")
    await expect(popup.locator("b")).toHaveText(["Noise · 81 / 100", "Sanitation · 91 / 100"])
    for (const details of await popup.locator("details").all()) {
      await details.locator("summary").click()
      await details.getByRole("button", { name: /contributing records/ }).click()
      await expect(details).toContainText("records in grid cells")
      await details.locator("summary").click()
    }
  })
  test(`Noise heatmap shows its NYC rank and matching records on ${vector ? "MapLibre" : "Leaflet"}`, async ({
    page,
  }) => {
    test.skip(!process.env.CITY_LAYERS || (vector && !process.env.VECTOR_MAP))
    await page.goto(
      `/${vector ? "?map=vector" : ""}#view=40.734,-73.977,${vector ? 13 : 14}&overlays=noise`,
      { waitUntil: "networkidle" },
    )
    await expect(page.locator("#heat-legend")).toBeVisible()
    const map = page.locator("#map")
    const bounds = (await map.boundingBox())!
    const x = bounds.x + bounds.width / 2,
      y = bounds.y + bounds.height / 2
    await expect
      .poll(async () => {
        const sample = await page.screenshot({
          clip: { x: x - 40, y: y - 40, width: 80, height: 80 },
        })
        return page.evaluate(async (data) => {
          const image = new Image()
          image.src = `data:image/png;base64,${data}`
          await image.decode()
          const ctx = document.createElement("canvas").getContext("2d")!
          ctx.drawImage(image, 0, 0)
          const pixels = ctx.getImageData(0, 0, 80, 80).data
          let purple = 0,
            blueGray = 0
          for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i]! > pixels[i + 1]! + 15 && pixels[i + 2]! > pixels[i]!) purple++
            if (
              pixels[i]! < 100 &&
              pixels[i + 2]! > pixels[i]! + 12 &&
              pixels[i]! - pixels[i + 1]! < 18
            )
              blueGray++
          }
          return { heatmap: purple > 2000, streets: blueGray > 50 }
        }, sample.toString("base64"))
      })
      .toEqual({ heatmap: true, streets: true })
    await page.mouse.click(x, y)
    const popup = page.locator(".city-popup")
    await expect(popup).toContainText("Noise · 92 / 100")
    await popup.getByText("View 1,111 contributing records").click()
    await expect(popup).toContainText("1,111 records in grid cells")
    await expect(popup.locator("div")).toHaveCount(5)
  })
}
