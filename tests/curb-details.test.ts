import { expect, it } from "vitest"
import { signSummary, parkingHoursActive, parkingPrices } from "../apps/api/explorer/curb-details"

it("checks New York time including summer, midnight and exclusive end times", () => {
  const hours = "Monday, Thursday · 11:30 AM–1 PM"
  expect(parkingHoursActive(hours, new Date("2026-07-06T15:30:00Z"))).toBe(true)
  expect(parkingHoursActive(hours, new Date("2026-07-06T17:00:00Z"))).toBe(false)
  const midnight = new Date("2026-12-15T05:00:00Z")
  expect(parkingHoursActive("Monday-Friday 6 PM-12 AM, Saturday 8 AM-12 AM", midnight)).toBe(false)
  expect(parkingHoursActive("Monday 10 PM-2 AM", midnight)).toBe(true)
  expect(parkingHoursActive("Monday 10 PM-2 AM except holidays", midnight)).toBeUndefined()
})
it("adds hourly prices in cents and preserves conditional prices", () => {
  expect(parkingPrices("$1.50 1st Hour / $2.50 2nd Hour")).toBe("1 hr $1.50\n2 hrs $4.00")
  const rate = "$1.50 1st Hour / $2.50 2nd Hour (Mon-Thurs)"
  expect(parkingPrices(rate)).toBe(rate)
})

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
