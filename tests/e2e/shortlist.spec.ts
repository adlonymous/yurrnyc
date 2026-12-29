import { expect, test } from "@playwright/test"
import { build } from "esbuild"
import type { ShortlistData } from "../../apps/api/explorer/shortlist.ts"

const view: ShortlistData = {
  hash: "#address=1&version=v1&snapshot=abc%2F123",
  address: "1 Example St, Bronx",
  bin: "1",
  period: "Nov 2026",
  radius: 250,
  housing: { complaints: 2, violations: 1, openViolations: 0, reportedProblems: { heat: 2 } },
  services: { noise: 3 },
}

// Run the explorer adapter with fixture pins, without sending any investigations.
test.beforeEach(async ({ page }) => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: "apps/api/explorer",
      contents: `
        import "./style.css"
        import "./shortlist.css"
        import { setupShortlist } from "./shortlist.ts"
        window.list = setupShortlist(document.querySelector("#target"), hash => location.hash = hash)
      `,
    },
    bundle: true,
    external: ["/nyc/overview.png"],
    outdir: "out",
    loader: { ".woff2": "dataurl", ".png": "dataurl" },
    write: false,
  })
  await page.route("**/shortlist-test", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<meta charset="utf-8"><style>${outputFiles.find((f) => f.path.endsWith(".css"))!.text}</style>
      <div id="panel"><section class="station"><h1>1 Example St</h1><div id="target"></div></section></div>
      <dialog id="records"></dialog><script>${outputFiles.find((f) => f.path.endsWith(".js"))!.text}</script>`,
    }),
  )
  await page.goto("http://localhost/shortlist-test")
})

function investigate(data: ShortlistData) {
  const adapter = window as typeof window & { list: { update(d: ShortlistData): void } }
  adapter.list.update(data)
}

test("ignore unsafe stored pins and treat stored labels as plain text", async ({ page }) => {
  await page.evaluate((data) => {
    const saved = { ...data, notes: "", checked: [] }
    localStorage.setItem(
      "yurrnyc.shortlist.v1",
      JSON.stringify([
        { ...saved, hash: "javascript:alert(1)" },
        { ...saved, address: "<img src=x onerror=alert(1)>" },
      ]),
    )
  }, view)
  await page.reload()
  await page.getByText("Shortlist (1)").click()
  await expect(page.getByText("<img src=x onerror=alert(1)>")).toBeVisible()
  await expect(page.locator("img")).toHaveCount(0)
})

test("local notes and checklist survive reload; reopen restores only the original pin", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 760 })
  const requests: string[] = []
  page.on("request", (request) => requests.push(request.url()))
  await page.evaluate(investigate, view)
  await page.getByText("Save address").click()
  await expect(page.locator("dialog").first()).toHaveAttribute("id", "records")
  await page.getByLabel(/Heat reports: 2/).check()
  await expect(page.getByLabel(/Nearby · Noise: 3/)).toBeVisible()
  await expect(page.getByLabel(/Open violations/)).toHaveCount(0)
  const notes = "<img src=x onerror=alert(1)> private"
  await page.getByLabel("Private notes").fill(notes)
  await page.keyboard.press("Escape")
  expect(requests).toEqual([])
  await page.reload()
  await page.getByText("Shortlist (1)").click()
  await page.locator("summary").click()
  await expect(page.getByLabel("Private notes")).toHaveValue(notes)
  await expect(page.getByLabel(/Heat reports: 2/)).toBeChecked()
  await expect(page.locator("img")).toHaveCount(0)
  await page.getByText("Reopen").click()
  expect(new URL(page.url()).hash).toBe(view.hash)
  await page.getByText("Shortlist (1)").click()
  page.once("dialog", (dialog) => dialog.accept())
  await page.getByText("Remove").click()
  await page.reload()
  await expect(page.getByText("Shortlist (0)")).toBeVisible()
})

test("compare only 2–4 distinct buildings at identical dates and radii", async ({ page }) => {
  for (let i = 1; i <= 7; i++) {
    await page.evaluate(investigate, {
      ...view,
      address: `Building ${i}`,
      hash: `#${i}`,
      bin: `${i}`,
      radius: i === 6 ? 100 : 250,
      period: i === 7 ? "Oct 2026" : view.period,
      services: i === 1 ? {} : { noise: 0 },
    })
    await page.getByText("Save address").click()
    await page.keyboard.press("Escape")
  }
  await page.getByText("Shortlist (7)").click()
  const select = (i: number) => page.getByRole("checkbox", { name: `Building ${i}` }).click()
  const compare = page.getByRole("button", { name: /Compare/ })
  await select(1)
  await expect(compare).toBeDisabled()
  for (const i of [6, 7]) {
    await select(i)
    await expect(compare).toBeDisabled()
    await select(i)
  }
  await select(2)
  await compare.click()
  await expect(page.getByRole("row", { name: /Noise/ })).toHaveText("NoiseUnavailable0")
  await page.getByText("Back to shortlist").click()
  for (const i of [3, 4, 5]) await select(i)
  await expect(compare).toBeDisabled()
  await select(5)
  await compare.click()
  await expect(page.getByRole("columnheader")).toHaveCount(5)
})
