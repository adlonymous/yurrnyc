import { createHash } from "node:crypto"
import { generateKeyPair, SignJWT } from "jose"
import { expect, it, vi } from "vitest"
import { forwardStagingRequest } from "../scripts/staging-gateway.mjs"

it("requires the staging Access audience and owner before forwarding to the private binding", async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS256")
  const email = "owner@example.test"
  const env = {
    HOST: "test.example",
    OWNER: createHash("sha256").update(email).digest("hex"),
    AUDIENCE: "staging",
    SERVICE_KEY: "server-only",
    ORIGIN: { fetch: vi.fn(() => new Response("ok")) },
  }
  const sign = (claims = {}) =>
    new SignJWT({
      email,
      type: "app",
      iss: "https://adlonymous.cloudflareaccess.com",
      sub: "user",
      aud: [env.AUDIENCE],
      exp: Math.floor(Date.now() / 1000) + 60,
      ...claims,
    })
      .setIssuedAt()
      .setProtectedHeader({ alg: "RS256" })
      .sign(privateKey)
  const call = (token, host = env.HOST) =>
    forwardStagingRequest(
      new Request(`https://${host}/v1/map/example/0`, {
        headers: {
          "cf-access-jwt-assertion": token,
          "X-Yurr-Staging-Key": "forged",
          Range: "bytes=0-127",
          Cookie: "session",
          Authorization: "private",
        },
      }),
      env,
      publicKey,
    )
  for (const claims of [
    { email: "wrong@example.test" },
    { aud: ["different"] },
    { exp: 1 },
    { type: "org" },
    { iss: "https://another.cloudflareaccess.com" },
  ]) {
    expect((await call(await sign(claims))).status).toBe(403)
  }
  expect((await call("")).status).toBe(403)
  expect((await call("invalid")).status).toBe(403)
  expect((await call(await sign(), "preview.example")).status).toBe(403)
  expect(env.ORIGIN.fetch).not.toHaveBeenCalled()
  expect((await call(await sign())).status).toBe(200)
  const request = env.ORIGIN.fetch.mock.calls[0][0]
  expect(Object.fromEntries(request.headers)).toEqual({
    "x-yurr-staging-key": env.SERVICE_KEY,
    range: "bytes=0-127",
  })
  expect(request.redirect).toBe("manual")
})
