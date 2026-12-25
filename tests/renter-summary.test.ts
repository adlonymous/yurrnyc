import { expect, it } from "vitest"
import { renterSummary } from "../apps/api/explorer/renter-summary"
import { groupHpdFilings } from "../apps/api/explorer/hpd-records"
import type { HpdEvent } from "../apps/api/src/hpd-events"

const problem = (date: string, duplicate = false): Extract<HpdEvent, { kind: "problem" }> => ({
  date,
  bin: "1000011",
  sourceId: date,
  kind: "problem",
  complaintId: date,
  major: "UNSANITARY CONDITION",
  minor: "PESTS",
  code: "ROACHES",
  duplicate,
  problemStatus: "OPEN",
  complaintStatus: "OPEN",
})
const violation = (
  violationClass: string,
  violationStatus: "Open" | "Close" = "Open",
): HpdEvent => ({
  date: "2026-05-03",
  bin: "1000011",
  sourceId: violationClass,
  kind: "violation",
  violationClass,
  violationStatus,
  orderNumber: "1",
  statusDate: "2026-05-10",
  currentStatus: "NOTICE",
})

it("counts distinct report months, omitting flagged duplicates from tips and evidence", () => {
  const { problems, tips } = renterSummary([
    problem("2026-01-01"),
    problem("2026-01-02"),
    problem("2026-02-01", true),
    problem("2026-03-01"),
  ])
  expect(problems[0]?.key).toBe("pests")
  expect(problems[0]?.reports).toHaveLength(3)
  expect([...problems[0]!.months]).toEqual(["2026-01", "2026-03"])
  expect(tips).toHaveLength(1)
  expect(tips[0]).toContain("pests")
})
it("groups different leak types while preserving the matching problems in each filing", () => {
  const leak = {
    ...problem("2026-01-01"),
    major: "WATER LEAK",
    minor: "DAMP SPOT",
    code: "FROM WALL OR CEILING",
  }
  const heavy = { ...leak, sourceId: "2", minor: "HEAVY FLOW", code: "AT WALL OR CEILING" }
  const ceiling = { ...leak, sourceId: "3", major: "PAINT/PLASTER", minor: "CEILING" }
  const rows = [leak, ceiling, heavy, { ...heavy, duplicate: true }]
  const { problems } = renterSummary(rows)
  expect(problems[0]).toMatchObject({ name: "Water leaks", reports: [leak, heavy] })
  expect(problems[1]).toMatchObject({ name: "Ceiling condition", reports: [ceiling] })
  expect(groupHpdFilings(problems[0]!.reports)).toEqual([[leak, heavy]])
  const order = violation("B")
  expect(groupHpdFilings([leak, order, ceiling, heavy])).toEqual([[leak, ceiling, heavy], [order]])
})
it("keeps non-severity classes separate and excludes closed violations", () => {
  const { open } = renterSummary([
    violation("I"),
    violation("A"),
    violation("C", "Close"),
    violation("B"),
    violation("C"),
  ])
  expect(open.map(([code, records]) => [code, records.length])).toEqual([
    ["C", 1],
    ["B", 1],
    ["A", 1],
    ["I", 1],
  ])
})
it("offers a neutral question when there are no linked issues", () => {
  const { tips, open } = renterSummary([violation("C", "Close"), problem("2026-01-02", true)])
  expect(open).toEqual([])
  expect(tips).toEqual(renterSummary([]).tips)
  expect(tips.join(" ")).not.toMatch(/violation|pest|mold/i)
})
