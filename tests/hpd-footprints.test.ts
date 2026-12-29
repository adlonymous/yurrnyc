import { expect, it } from "vitest"
import { createFootprintLayer } from "../apps/api/explorer/hpd-footprint-layer"
import {
  footprintCounts,
  footprintRanks,
  type FootprintCounts,
} from "../apps/api/src/hpd-footprints"
import type { HpdEvent } from "../apps/api/src/hpd-events"

it("counts distinct filings for the verified HPD building, including blank BINs and excluding out-of-window events", () => {
  const problem: HpdEvent = {
    kind: "problem",
    bin: "3117134",
    date: "2025-12-01",
    sourceId: "1",
    complaintId: "123",
    major: "",
    minor: "",
    code: "",
    duplicate: false,
    problemStatus: "",
    complaintStatus: "",
  }
  const violation: HpdEvent = {
    kind: "violation",
    bin: "3117134",
    date: "2026-11-30",
    sourceId: "2",
    violationStatus: "Open",
    violationClass: "C",
    orderNumber: "",
    currentStatus: "",
    statusDate: "",
  }
  const count = (events: HpdEvent[]) =>
    footprintCounts("3117134", events, "2025-12-01", "2026-12-01", 0)
  expect(
    count([
      problem,
      { ...problem, sourceId: "3", bin: "" },
      violation,
      violation,
      { ...problem, date: "2026-12-01", complaintId: "456" },
    ]),
  ).toEqual([3117134, 1, 1, 2, 1, 0])
  expect(() => count([{ ...problem, bin: "3117133" }])).toThrow("BIN mismatch")
})

it("distinguishes covered zeroes from unavailable BINs and gives tied buildings equal ranks", () => {
  const rows: FootprintCounts[] = [
    [3117134, 9, 12, 12, 2, 0],
    [3117133, 19, 59, 35, 51, 0],
    [3117108, 9, 0, 9, 0, 0],
    [3117109, 0, 0, 0, 0, 0],
  ]
  const { population, ranks } = footprintRanks(rows, 1)
  expect(population).toBe(3)
  expect([...ranks]).toEqual([
    [9, 34],
    [19, 84],
  ])
  const layer = createFootprintLayer(rows, "complaints")
  expect(layer.color("3117134")).toBe(layer.color("3117108"))
  expect(new Set(["3117134", "3117133", "3117109", "3117000"].map(layer.color)).size).toBe(4)
  expect(createFootprintLayer(rows, "violations").color("3117108")).toBe(layer.color("3117109"))
})
