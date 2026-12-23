import { expect, test } from "@playwright/test"
import { gzipSync } from "node:zlib"

test("streets cover the map throughout a long drag before pointer release", async ({ page }) => {
  if (!process.env.CITYWIDE) {
    // Offline CI: one long street crosses the entire drag at the initial NYC latitude.
    await page.route("**/nyc/*", (route) => {
      const file = route.request().url().split("/").pop()
      if (file === "streets.json")
        return route.fulfill({ json: ["-3695_2043", "-3696_2043", "-3697_2043"] })
      if (file === "buildings.json") return route.fulfill({ json: [] })
      if (file === "street-overview.bin")
        return route.fulfill({
          body: gzipSync(JSON.stringify({ "-3696_2043": [2, 0, 17033, 20000, 17033] })),
        })
      const road = [
        1,
        "road",
        "Test Street",
        24,
        [
          [
            [-74, 40.870331],
            [-73.8, 40.870331],
          ],
        ],
      ]
      return route.fulfill({ body: gzipSync(JSON.stringify(file === "land.bin" ? [] : [road])) })
    })
    await page.route("**/v1/investigations", (route) =>
      route.fulfill({ status: 404, json: { error: "No address fixture" } }),
    )
  }
  await page.setViewportSize({ width: 1440, height: 850 })
  await page.goto("/#view=40.870331,-73.890127,16", { waitUntil: "networkidle" })
  await expect(page.locator("canvas.city")).toHaveAttribute("width", /\d+/)
  const detail = await page.locator("canvas.city").elementHandle()
  const map = page.locator("#map")
  const box = (await map.boundingBox())!
  // A single pointer update can travel farther than the overscan. Check at each
  // pane translation, before a later animation frame can cover the gap.
  await map.evaluate((node) => {
    const observer = new MutationObserver(() => {
      const rect = node.querySelector("canvas.city")!.getBoundingClientRect()
      const view = node.getBoundingClientRect()
      const gap = Math.max(
        rect.left - view.left,
        view.right - rect.right,
        rect.top - view.top,
        view.bottom - rect.bottom,
      )
      if (gap > 0) node.setAttribute("data-pan-gap", String(gap))
    })
    observer.observe(node.querySelector(".leaflet-map-pane")!, {
      attributes: true,
      attributeFilter: ["style"],
    })
  })
  await page.mouse.move(box.x + 120, box.y + 180)
  await page.mouse.down()
  for (const offset of [240, 480, 720]) {
    await page.mouse.move(box.x + 120 + offset, box.y + 180, { steps: 8 })
    const edge = await map.evaluate(async (node) => {
      await new Promise(requestAnimationFrame)
      const canvas = node.querySelector<HTMLCanvasElement>("canvas.city")!
      const view = node.getBoundingClientRect(),
        rect = canvas.getBoundingClientRect()
      const gap = Math.max(0, rect.left - view.left, view.right - rect.right)
      const ratio = canvas.width / rect.width
      const pixels = canvas
        .getContext("2d")!
        .getImageData(
          (view.left - rect.left) * ratio,
          (view.top - rect.top) * ratio,
          90 * ratio,
          view.height * ratio,
        ).data
      let roads = 0
      for (let i = 0; i < pixels.length; i += 4)
        if (pixels[i] === 255 && pixels[i + 1] === 255 && pixels[i + 2] === 255) roads++
      return { gap, roads }
    })
    expect(edge.gap, `Unpainted pixels after ${offset}px drag`).toBe(0)
    expect(edge.roads).toBeGreaterThan(100)
  }
  await page.mouse.up()
  await page.locator(".leaflet-control-zoom-out").click()
  // A connected canvas can still be the scaled bitmap from the zoom animation.
  await expect
    .poll(() => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("view")?.split(",")[2])
    .toBe("15.00")
  await page.waitForFunction((canvas) => canvas.isConnected, detail)
  await page.mouse.move(box.x + 40, box.y + 160)
  await page.mouse.down()
  await detail.evaluate((canvas) => {
    const observer = new MutationObserver((records) => {
      if (records.some((record) => Array.from(record.removedNodes).includes(canvas))) {
        canvas.setAttribute("data-preview-used", "true")
        observer.disconnect()
      }
    })
    observer.observe(document.querySelector(".leaflet-tile-pane")!, { childList: true })
  })
  await page.mouse.move(box.x + box.width - 40, box.y + 160)
  await page.waitForFunction(
    (canvas) => canvas.isConnected && canvas.hasAttribute("data-preview-used"),
    detail,
  )
  await page.mouse.up()
  expect(await map.getAttribute("data-pan-gap")).toBeNull()
})

test("wheel zoom starts immediately and keeps the map covered in both directions", async ({
  page,
}) => {
  test.skip(!process.env.CITYWIDE, "Requires citywide geometry and address pin")
  await page.goto("/", { waitUntil: "networkidle" })
  await page.getByLabel("Street address and borough").fill("2860 Grand Concourse, Bronx")
  await page.getByLabel("Search address").click()
  await expect(page.locator(".pin")).toBeVisible()
  const result = await page.locator("#map").evaluate(async (node) => {
    const map = node.getBoundingClientRect()
    const pin = node.querySelector(".pin")!
    const start = pin.getBoundingClientRect().left
    let gap = 0
    const steps = []
    for (const deltaY of [100, -100]) {
      const before = pin.getBoundingClientRect().left
      node.dispatchEvent(
        new WheelEvent("wheel", {
          deltaY,
          clientX: map.left + map.width * 0.25,
          clientY: map.top + map.height * 0.4,
          bubbles: true,
          cancelable: true,
        }),
      )
      const first = pin.getBoundingClientRect().left
      const positions = new Set([first])
      for (let i = 0; i < 14; i++) {
        await new Promise(requestAnimationFrame)
        const rect = node.querySelector("canvas.city")!.getBoundingClientRect()
        gap = Math.max(
          gap,
          rect.left - map.left,
          map.right - rect.right,
          rect.top - map.top,
          map.bottom - rect.bottom,
        )
        positions.add(pin.getBoundingClientRect().left)
      }
      steps.push({ first: first - before, count: positions.size })
    }
    return { gap, steps, drift: Math.abs(pin.getBoundingClientRect().left - start) }
  })
  expect(result.steps[0]!.first).toBeLessThan(0)
  expect(result.steps[1]!.first).toBeGreaterThan(0)
  for (const step of result.steps) expect(step.count).toBeGreaterThan(1)
  expect(result.drift).toBeLessThanOrEqual(1)
  expect(result.gap).toBeLessThanOrEqual(1)
})
