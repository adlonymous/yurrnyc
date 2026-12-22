/** Agency keys and source statuses are distinct for reported problems and violations. */
export type HpdEvent = {
  date: string
  sourceId: string
  bin: string
} & (
  | {
      kind: "problem"
      complaintId: string
      major: string
      minor: string
      code: string
      duplicate: boolean
      problemStatus: string
      complaintStatus: string
    }
  | {
      kind: "violation"
      violationClass: string
      orderNumber: string
      violationStatus: "Open" | "Close"
      currentStatus: string
      statusDate: string
    }
)

/** Each complaint may contain several problems. Flagged duplicates stay visible in evidence. */
export function summarizeHousing(events: HpdEvent[]) {
  const complaints = new Set<string>()
  let problems = 0,
    flaggedDuplicates = 0,
    violations = 0,
    openViolations = 0
  const reportedProblems = { heat: 0, hotWater: 0, mold: 0, pests: 0 }
  for (const event of events) {
    if (event.kind === "violation") {
      violations++
      if (event.violationStatus === "Open") openViolations++
      continue
    }
    complaints.add(event.complaintId)
    problems++
    if (event.duplicate) {
      flaggedDuplicates++
      continue
    }
    if (["NO HEAT", "NO HEAT AND NO HOT WATER", "HEAT ON IN SUMMER"].includes(event.code))
      reportedProblems.heat++
    // HPD also files hot-water problems under PLUMBING / WATER SUPPLY.
    if (["NO HOT WATER", "NO HEAT AND NO HOT WATER", "SCALDING HOT WATER"].includes(event.code))
      reportedProblems.hotWater++
    if (event.minor === "MOLD") reportedProblems.mold++
    if (event.minor === "PESTS") reportedProblems.pests++
  }
  return {
    complaints: complaints.size,
    problems,
    flaggedDuplicates,
    reportedProblems,
    violations,
    openViolations,
  }
}
