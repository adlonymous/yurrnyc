import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { publicBundleDigest, requireStagingPromotion } from "../scripts/staging-promotion.ts"

it("only promotes the active staging release with its exact public files and data", async () => {
  const root = mkdtempSync(join(tmpdir(), "staging-promotion-"))
  try {
    mkdirSync(join(root, "public"))
    for (const name of [
      "worker.js",
      "public-worker.mjs",
      "public/index.html",
      "public/explorer.js",
    ])
      writeFileSync(join(root, name), name)
    const release = "a".repeat(64)
    const active = { percentage: 100, version_id: "12345678-1234-1234-1234-123456789abc" }
    const bindings = {
      STAGING_RELEASE: release,
      STAGED_PUBLIC_SHA256: publicBundleDigest(root),
      STAGED_DATA_SHA256: "eaf1ad433b5408b41cbc4473a8617b59d62b5634c3aa08c6203dbad75e1e4037",
    }
    const send: typeof fetch = async (url) =>
      Response.json({
        success: true,
        result: String(url).endsWith("/deployments")
          ? { deployments: [{ versions: [active] }] }
          : {
              resources: {
                bindings: Object.entries(bindings).map(([name, text]) => ({
                  name,
                  text,
                  type: "plain_text",
                })),
              },
            },
      })
    const check = (id = release) => requireStagingPromotion("account", id, "token", send, root)
    await expect(check()).resolves.toBe(release)
    await expect(check("")).rejects.toThrow(/requires/)
    await expect(check("b".repeat(64))).rejects.toThrow(/currently deployed/)
    active.percentage = 50
    await expect(check()).rejects.toThrow(/one active version/)
    active.percentage = 100
    writeFileSync(join(root, "public/index.html"), "changed")
    await expect(check()).rejects.toThrow(/bundle/)
    bindings.STAGED_DATA_SHA256 = ""
    await expect(check()).rejects.toThrow(/storage/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
