import { chromium } from "@playwright/test"

// Run against a local citywide build. Replay with SEED and WIDTH.
const seed = Number(process.env.SEED ?? 721)
let state = seed
const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296
const width = Number(process.env.WIDTH ?? 1440)
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
try {
  const page = await browser.newPage({
    viewport: { width, height: 850 },
    hasTouch: true,
    isMobile: width < 600,
    deviceScaleFactor: width < 600 ? 2 : 1,
  })
  const errors = []
  page.on("pageerror", (e) => errors.push(e.message))
  await page.goto(process.env.SMOKE_URL ?? "http://127.0.0.1:8792/", { waitUntil: "networkidle" })
  await page.locator(".pin").first().waitFor()
  const box = await page.locator("#map").boundingBox()
  const cdp = await page.context().newCDPSession(page)
  await page.evaluate(() => {
    const map = document.querySelector("#map")
    const stats = (window.gestureStats = {
      phase: "start",
      frames: [],
      long: [],
      pinches: 0,
      wheels: 0,
    })
    map.addEventListener(
      "touchmove",
      (e) => {
        if (e.touches.length === 2) stats.pinches++
      },
      { passive: true },
    )
    map.addEventListener("wheel", () => stats.wheels++, { passive: true })
    new PerformanceObserver((entries) => {
      for (const e of entries.getEntries()) stats.long.push(Math.round(e.duration))
    }).observe({ type: "longtask" })
    let last = performance.now()
    function sample() {
      const now = performance.now()
      const c = map.querySelector("canvas.city").getBoundingClientRect(),
        r = map.getBoundingClientRect()
      const gap = Math.max(
        0,
        c.left - r.left,
        r.right - c.right,
        c.top - r.top,
        r.bottom - c.bottom,
      )
      stats.frames.push([stats.phase, Math.round(now - last), Math.round(gap), Math.round(c.width)])
      last = now
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  })
  const touch = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints })
  const phase = (name) => page.evaluate((name) => (window.gestureStats.phase = name), name)
  const frames = (n) =>
    page.evaluate(async (n) => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame)
    }, n)
  for (let i = 0; i < 24; i++) {
    const x = box.x + box.width * (0.32 + 0.36 * random()),
      y = box.y + box.height * (0.35 + 0.3 * random())
    const kind =
      i % 4 === 0
        ? "pinch"
        : i % 4 === 1
          ? "wheel"
          : i % 4 === 2
            ? "reverse"
            : random() < 0.5
              ? "drag"
              : "pinch"
    await phase(`${i}-${kind}`)
    if (kind === "pinch") {
      const radius = Math.min(box.width * 0.28, box.height * 0.27)
      const inward = random() < 0.65
      const angle = random() * Math.PI
      const distance = 0.21 + 0.26 * random()
      for (let j = 0; j <= 16; j++) {
        const t = inward ? 1 - j / 16 : j / 16
        const r = radius * (distance + (1 - distance) * t)
        await touch(
          j ? "touchMove" : "touchStart",
          [-1, 1].map((s, id) => ({
            x: x + s * r * Math.cos(angle) + j * 0.6,
            y: y + s * r * Math.sin(angle),
            id,
          })),
        )
      }
      await touch("touchEnd", [])
    } else if (kind === "drag") {
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + box.width * (random() - 0.5) * 0.6, y + box.height * 0.23, {
        steps: 6,
      })
      await page.mouse.up()
    } else {
      await page.mouse.move(x, y)
      const sign = random() < 0.55 ? 1 : -1
      for (let j = 0; j < 9; j++)
        await page.mouse.wheel(
          0,
          sign *
            (kind === "reverse" && j >= 4 ? -1 : 1) *
            (kind === "wheel" ? 4 + random() * 22 : 50 + random() * 60),
        )
    }
    if (i % 3 === 2) {
      await phase(`${i}-settle`)
      await frames(18)
    }
  }
  await frames(24)
  const { frames: results, long, pinches, wheels } = await page.evaluate(() => window.gestureStats)
  console.log({
    seed,
    width,
    pinches,
    wheels,
    errors,
    long,
    frames: results.length,
    maxGap: Math.max(...results.map((f) => f[2])),
  })
  for (const kind of ["pinch", "wheel", "reverse", "drag", "settle"]) {
    const samples = results.filter((f) => f[0].endsWith(kind)).sort((a, b) => b[1] - a[1])
    if (samples.length)
      console.log(kind, {
        p95: samples[Math.floor(samples.length * 0.05)][1],
        worst: samples[0].slice(0, 2),
        over33: samples.filter((f) => f[1] > 33).length,
        changed: samples.some((f) => f[3] !== samples[0][3]),
      })
  }
  if (errors.length || !pinches || !wheels || results.some((f) => f[2] > 1)) process.exitCode = 1
} finally {
  await browser.close()
}
