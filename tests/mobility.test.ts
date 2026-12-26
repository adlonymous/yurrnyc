import { expect, it } from "vitest"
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
