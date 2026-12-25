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
      /** NYC local status date. Older releases lack per-problem outcome details. */
      problemStatusDate?: string | null
      outcome?: { label: string; description: string } | null
    }
  | {
      kind: "violation"
      violationClass: string
      orderNumber: string
      violationStatus: "Open" | "Close"
      currentStatus: string
      statusDate: string
      /** Absent on legacy snapshots; null when HPD left a field blank. */
      originalCorrectByDate?: string | null
      newCorrectByDate?: string | null
      originalCertifyByDate?: string | null
      newCertifyByDate?: string | null
      certifiedDate?: string | null
    }
)

/** HPD class I and other non-severity codes stay distinct from A–C. */
export function violationSeverity(code: string) {
  switch (code) {
    case "A":
      return "non-hazardous"
    case "B":
      return "hazardous"
    case "C":
      return "immediately hazardous"
    default:
      return "severity unspecified"
  }
}

/** Compare complete NYC December–February winters, including those with no linked reports. */
export function housingTrends(
  events: HpdEvent[],
  period: { fromInclusive: string; toExclusive: string },
) {
  const winters: {
    fromInclusive: string
    toExclusive: string
    reportedProblems: ReturnType<typeof summarizeHousing>["reportedProblems"]
  }[] = []
  for (
    let year = Number(period.fromInclusive.slice(0, 4));
    year < Number(period.toExclusive.slice(0, 4));
    year++
  ) {
    const fromInclusive = `${year}-12-01`
    const toExclusive = `${year + 1}-03-01`
    if (fromInclusive < period.fromInclusive || toExclusive > period.toExclusive) continue
    const rows = events.filter((e) => e.date >= fromInclusive && e.date < toExclusive)
    winters.push({
      fromInclusive,
      toExclusive,
      reportedProblems: summarizeHousing(rows).reportedProblems,
    })
  }
  const topics = ["heat", "hotWater", "mold", "pests"] as const
  const recurring = topics.filter(
    (topic) => winters.filter((w) => w.reportedProblems[topic] > 0).length >= 2,
  )
  const classes = new Map<
    string,
    { violationClass: string; severity: string; total: number; open: number; certified: number }
  >()
  for (const event of events) {
    if (event.kind !== "violation") continue
    const code = event.violationClass
    const entry = classes.get(code) ?? {
      violationClass: code,
      severity: violationSeverity(code),
      total: 0,
      open: 0,
      certified: 0,
    }
    entry.total++
    if (event.violationStatus === "Open") entry.open++
    if (event.certifiedDate) entry.certified++
    classes.set(code, entry)
  }
  return {
    winters,
    recurring,
    violationClasses: [...classes.values()].sort((a, b) =>
      a.violationClass.localeCompare(b.violationClass),
    ),
  }
}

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
