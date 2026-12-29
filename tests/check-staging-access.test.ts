import { expect, it } from "vitest"
import { checkStagingAccess } from "../scripts/check-staging-access.ts"

it("requires a real sign-in redirect and rejects public tile responses, including forged requests", async () => {
  const digest = "1".repeat(64)
  const login = () =>
    Response.redirect(
      "https://adlonymous.cloudflareaccess.com/cdn-cgi/access/login/yurrnyc-staging.adlonymous.workers.dev",
    )
  await checkStagingAccess(digest, async () => login())
  await expect(
    checkStagingAccess(digest, async () => new Response(null, { status: 403 })),
  ).rejects.toThrow("Expected Cloudflare Access")
  await expect(
    checkStagingAccess(digest, async (_, init) => {
      const headers = new Headers(init?.headers)
      return headers.has("range") && headers.has("X-Yurr-Staging-Key")
        ? new Response(null, { status: 206 })
        : login()
    }),
  ).rejects.toThrow("Unexpected staging status 206")
  await expect(
    checkStagingAccess(digest, async () => Response.redirect("https://example.org/")),
  ).rejects.toThrow("Unexpected staging authentication destination")
})
