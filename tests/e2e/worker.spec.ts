import { test, expect } from "@playwright/test"

test("a browser can reach the Worker and request a distance", async ({ page }) => {
  await expect(async () => {
    const health = await page.goto("/health")
    expect(await health?.json()).toEqual({ service: "yurrnyc", status: "ok" })
  }).toPass({ timeout: 30000 })
  const distance = await page.evaluate(async () => {
    const response = await fetch("/v1/distance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        origin: { latitude: 40.75, longitude: -73.99 },
        destination: { latitude: 40.75, longitude: -73.99 },
      }),
    })
    return response.json()
  })
  expect(distance).toEqual({ meters: 0, model: "WGS84" })
})
