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
  await page.goto("/", { waitUntil: "networkidle" })
  await expect(page.locator("canvas.city")).toHaveAttribute("width", /\d+/)
  const map = page.locator("#map")
  const box = (await map.boundingBox())!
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
})
