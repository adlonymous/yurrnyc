import { violationSeverity, type HpdEvent } from "../src/hpd-events"

type Problem = Extract<HpdEvent, { kind: "problem" }>
type Violation = Extract<HpdEvent, { kind: "violation" }>
type Filing = Problem[] | [Violation]
function text<K extends keyof HTMLElementTagNameMap>(tag: K, value: string) {
  const node = document.createElement(tag)
  node.textContent = value
  return node
}
function sentence(value: string) {
  return value.slice(0, 1).toUpperCase() + value.slice(1).toLowerCase()
}
function status(value: string) {
  return value.toUpperCase() === "CLOSE" ? "Closed" : sentence(value) || "Unknown"
}
function localDate(date: string) {
  return new Date(date.slice(0, 10)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  })
}
function subject(event: HpdEvent) {
  if (event.kind === "violation")
    return `Class ${event.violationClass} · ${violationSeverity(event.violationClass)}`
  if (event.major === "WATER LEAK")
    return sentence(`${event.minor} ${event.code === "N/A" ? "" : event.code}`.trim())
  return sentence(event.code && event.code !== "N/A" ? event.code : event.minor || event.major)
}

/** Preserve sorting and group before pagination so one filing never spans display pages. */
export function groupHpdFilings(rows: HpdEvent[]) {
  const filings: Filing[] = []
  const complaints = new Map<string, Problem[]>()
  for (const event of rows) {
    if (event.kind === "violation") {
      filings.push([event])
      continue
    }
    let filing = complaints.get(event.complaintId)
    if (!filing) {
      filing = []
      complaints.set(event.complaintId, filing)
      filings.push(filing)
    }
    filing.push(event)
  }
  return filings
}

/** Direct city links are live, separate from the statuses in a pinned release. */
export function hpdSourceLink(kind: "problem" | "complaint" | "violation", id: string) {
  const label = `${sentence(kind)} #${id}`
  if (!/^\d+$/.test(id)) return text("span", label)
  const link = text("a", `${label} ↗`)
  const resource = kind === "violation" ? "wvxf-dwi5.json?violationid" : `ygpa-z7cr.json?${kind}_id`
  link.href = `https://data.cityofnewyork.us/resource/${resource}=${id}`
  link.target = "_blank"
  link.rel = "noopener noreferrer"
  link.title = "Open current NYC Open Data record (JSON)"
  return link
}

function counts(title: string, labels: string[]) {
  const block = document.createElement("div")
  block.className = "hpd-breakdown"
  block.append(text("h3", title))
  const totals = new Map<string, number>()
  for (const label of labels) totals.set(label, (totals.get(label) ?? 0) + 1)
  const sorted = [...totals].sort((a, b) => b[1] - a[1])
  const extra = document.createElement("details")
  extra.append(text("summary", `Show ${sorted.length - 4} more`))
  for (const [index, [name, n]] of sorted.entries()) {
    const line = document.createElement("div")
    const bar = document.createElement("i")
    bar.style.setProperty("--amount", `${(100 * n) / sorted[0]![1]}%`)
    line.append(text("span", name), bar, text("b", String(n)))
    ;(index < 4 ? block : extra).append(line)
  }
  if (sorted.length > 4) block.append(extra)
  return block
}

/** Totals describe the selected issue and period; month selection filters the history below. */
export function hpdBreakdown(events: HpdEvent[]) {
  const block = document.createElement("div")
  const problems = events.filter((e) => e.kind === "problem")
  const violations = events.length - problems.length
  const complaints = new Set(problems.map((e) => e.complaintId)).size
  const parts = []
  if (problems.length)
    parts.push(
      `${problems.length} reported ${problems.length === 1 ? "problem" : "problems"} across ${complaints} ${complaints === 1 ? "complaint" : "complaints"}`,
    )
  if (violations) parts.push(`${violations} ${violations === 1 ? "violation" : "violations"}`)
  block.append(text("b", parts.join(" · ")))
  if (events.length) {
    block.append(
      counts(
        violations
          ? problems.length
            ? "Report types & violation classes"
            : "Violation classes"
          : "What was reported",
        events.map(subject),
      ),
    )
    block.append(
      counts(
        "HPD outcomes",
        events.map((e) =>
          e.kind === "violation"
            ? e.currentStatus
            : (e.outcome?.label ?? `${status(e.problemStatus)} · Reason unavailable`),
        ),
      ),
    )
    if (problems.some((e) => e.problemStatus.toUpperCase() === "CLOSE"))
      block.append(text("p", "A closed complaint doesn’t confirm a repair."))
    const latest = events.reduce((a, b) => (a.date > b.date ? a : b))
    block.append(
      text(
        "p",
        `Latest ${latest.kind === "problem" ? "report" : "inspection"} in this period: ${localDate(latest.date)}.`,
      ),
    )
  }
  return block
}

function problemDetail(event: Problem) {
  const item = document.createElement("div")
  item.className = "hpd-entry"
  item.append(
    text(
      "b",
      `${subject(event)} · ${status(event.problemStatus)}${event.duplicate ? " · Flagged duplicate" : ""}`,
    ),
  )
  item.append(text("p", [event.major, event.minor, event.code].filter(Boolean).join(" › ")))
  const outcome = event.outcome?.label ?? "Reason unavailable in this snapshot"
  item.append(
    text(
      "div",
      outcome + (event.problemStatusDate ? ` · ${localDate(event.problemStatusDate)}` : ""),
    ),
  )
  if (event.outcome) {
    const agency = document.createElement("details")
    agency.append(text("summary", "HPD’s original wording"), text("p", event.outcome.description))
    item.append(agency)
  }
  item.append(hpdSourceLink("problem", event.sourceId))
  return item
}

/** Display agency IDs, per-problem outcomes and violation deadlines without inferring repairs. */
export function renderHpdFiling(filing: Filing) {
  const first = filing[0]!
  const row = document.createElement("div")
  row.className = "hpd-filing"
  const details = document.createElement("details")
  const heading = document.createElement("summary")
  const date = text("time", localDate(first.date))
  date.dateTime = first.date.slice(0, 10)
  const names = [...new Set(filing.map(subject))]
  const problems = first.kind === "problem"
  heading.append(
    date,
    text("b", names.join(" & ")),
    text("span", status(problems ? first.complaintStatus : first.violationStatus)),
  )
  details.append(heading)
  if (problems) {
    details.append(hpdSourceLink("complaint", first.complaintId))
    for (const event of filing) if (event.kind === "problem") details.append(problemDetail(event))
  } else {
    const item = document.createElement("div")
    item.className = "hpd-entry"
    item.append(
      text(
        "b",
        `Class ${first.violationClass} violation · ${first.violationStatus} · ${first.currentStatus}`,
      ),
    )
    item.append(text("p", `Order ${first.orderNumber} · Inspected ${localDate(first.date)}`))
    for (const [label, value] of [
      ["Status updated", first.statusDate],
      ["Correct by", first.newCorrectByDate || first.originalCorrectByDate],
      ["Certify by", first.newCertifyByDate || first.originalCertifyByDate],
      ["Certified", first.certifiedDate],
    ] as const)
      if (value) item.append(text("p", `${label}: ${localDate(value)}`))
    item.append(hpdSourceLink("violation", first.sourceId))
    details.append(item)
  }
  row.append(details)
  return row
}
