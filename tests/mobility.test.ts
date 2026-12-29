import { expect, it } from "vitest"
import { nextDepartures } from "../apps/api/explorer/departures"

it("orders previous service-day departures alongside today's New York timetable", () => {
  expect(
    nextDepartures(
      { "2026-12-25": ["holiday"], "2026-12-26": ["weekend"] },
      [
        ["holiday", "A", [86400 + 600]],
        ["weekend", "B", [120, 900]],
        ["weekday", "C", [420]],
      ],
      new Date("2026-12-26T05:05:00Z"),
    ),
  ).toEqual([
    { seconds: 600, destination: "A" },
    { seconds: 900, destination: "B" },
  ])
})
import { dockAvailability, mobilityDataset } from "../apps/api/explorer/mobility"

const station = {
  station_id: "1",
  is_installed: 1,
  is_renting: 1,
  is_returning: 1,
  last_reported: 1000,
  num_bikes_available: 3,
  num_docks_available: 0,
}
it("distinguishes a full station from unavailable returns or an old report", () => {
  expect(dockAvailability(station, 1100)).toMatchObject({ bikes: 3, docks: 0 })
  expect(dockAvailability({ ...station, is_returning: 0 }, 1100)?.docks).toBeUndefined()
  expect(dockAvailability({ ...station, is_installed: 0 }, 1100)).toBeUndefined()
  expect(dockAvailability(station, 1301)).toBeUndefined()
  expect(dockAvailability(station, 900)).toBeUndefined()
})
it("reads one facility file across independently selected sports", () => {
  expect(mobilityDataset("basketball")).toBe("recreation")
  expect(mobilityDataset("tennis")).toBe("recreation")
  expect(mobilityDataset("busLanes")).toBe("busLanes")
})
