import { describe, expect, it } from "vitest"
import {
  answerQuestion,
  planQuestion,
  type InvestigationRecord,
} from "../apps/api/explorer/investigation-agent"

const base = { sourceId: "1", bin: "1000000", date: "2026-02-01" }
const problem = {
  ...base,
  kind: "problem",
  complaintId: "27",
  major: "PLUMBING",
  minor: "WATER SUPPLY",
  code: "NO HOT WATER",
  duplicate: false,
  problemStatus: "Open",
  complaintStatus: "Open",
} as const
const violation = {
  ...base,
  kind: "violation",
  violationClass: "B",
  orderNumber: "1",
  violationStatus: "Open",
  currentStatus: "Issued",
  statusDate: base.date,
} as const
const nearby = { sourceId: "1", location: { latitude: 40.7, longitude: -74 }, distanceMeters: 100 }
const noise = {
  ...nearby,
  topic: "noise",
  createdAt: "2026-11-01",
  agency: "DEP",
  complaintType: "Noise",
  status: "Open",
} as const
const records: InvestigationRecord[] = [
  problem,
  { ...problem, duplicate: true, sourceId: "2" },
  violation,
  { ...violation, sourceId: "2", violationStatus: "Close" },
  noise,
  { ...noise, sourceId: "2", createdAt: "2026-11-02" },
  { ...nearby, inspectedAt: base.date },
]
function ask(text: string) {
  const plan = planQuestion(text)
  if ("message" in plan) throw new Error(plan.message)
  return answerQuestion(plan, records)
}
describe("pinned investigation answers", () => {
  it("uses HPD complaint identities and preserves all problem citations", () => {
    const answer = ask("How many complaints?")
    expect(answer.text).toContain("1 distinct complaint.")
    expect(answer.items.map((r) => r.sourceId)).toEqual(["1", "2"])
  })
  it("uses HPD topic and duplicate rules, including plumbing", () => {
    expect(ask("Hot water complaints?").items).toEqual([problem])
    expect(ask("Heat?").text).toContain("0 heat reports")
  })
  it("only cites violations marked open at extraction", () => {
    const answer = ask("Any open violations?")
    expect(answer.items).toEqual([violation])
    expect(answer.text).toContain("at extraction")
    expect(planQuestion("How many were open?", "violations")).toMatchObject({ subject: "open" })
  })
  it("keeps all report IDs and puts the latest first", () => {
    const answer = ask("When was the last noise report?")
    expect(answer.items.map((r) => r.sourceId)).toEqual(["2", "1"])
    expect(answer.text).toContain("2026-11-02")
  })
  it("does not turn inspections into confirmed infestations", () => {
    const answer = ask("Are there rats?")
    expect(answer.items).toHaveLength(1)
    expect(answer.text).toContain("cannot confirm")
  })
  it("carries the subject into a narrower search", () => {
    expect(planQuestion("What about November within 100 meters?", "noise")).toMatchObject({
      subject: "noise",
      meters: 100,
      from: "2026-11-01",
    })
  })
  it.each([
    "Noise and parking?",
    "Is this building safe?",
    "What about 900 meters?",
    "How many schools?",
    "Parking availability?",
    "Heat within 250 m?",
    "Noise in 2024?",
    "Closed violations?",
    "Noise at 123 Main St?",
  ])("declines unsupported scope: %s", (text) => {
    expect(planQuestion(text, "noise")).toHaveProperty("message")
  })
})
