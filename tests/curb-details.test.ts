import { expect, it } from "vitest"
import { signSummary } from "../apps/api/explorer/curb-details"

it("keeps parking, standing and stopping restrictions distinct", () => {
  expect(signSummary("NO STANDING ANYTIME --> (SUPERSEDES SP-10BA)")).toEqual({
    title: "No standing",
    hours: "Anytime",
  })
  expect(signSummary("NO STOPPING ANYTIME <->")?.title).toBe("No stopping")
  expect(
    signSummary("NO PARKING (SANITATION BROOM SYMBOL) MONDAY THURSDAY 11:30AM-1PM <->")?.hours,
  ).toBe("Monday, Thursday · 11:30 AM–1 PM")
})
it("falls back to original wording for exceptions and compound restrictions", () => {
  expect(signSummary("NO PARKING ANYTIME EXCEPT AUTHORIZED VEHICLES")).toBeUndefined()
  expect(signSummary("NO STANDING MONDAY 8AM-4PM EXCEPT SCHOOLS")).toBeUndefined()
})
