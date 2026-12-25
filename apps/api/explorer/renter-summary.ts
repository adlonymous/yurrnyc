import { summarizeHousing, violationSeverity, type HpdEvent } from "../src/hpd-events"

const topics = [
  ["heat", "Heat", "Ask how to report a heating outage and who handles it after hours."],
  ["hotWater", "Hot water", "Run the shower and check whether the water stays hot."],
  ["mold", "Mold", "Check ceilings and under sinks for water stains. Ask about leak repairs."],
  [
    "pests",
    "Pests",
    "Look for gaps around pipes and ask when the building was last treated for pests.",
  ],
] as const

/** Group only the selected building and period. Distinct report months do not imply continuous conditions. */
export function renterSummary(events: HpdEvent[]) {
  const classes = new Map<string, HpdEvent[]>()
  const tracked = topics.map(([key, name, tip]) => ({
    key,
    name,
    tip,
    reports: [] as HpdEvent[],
    months: new Set<string>(),
  }))
  const other = new Map<
    string,
    { key: string; name: string; tip: string; reports: HpdEvent[]; months: Set<string> }
  >()
  for (const event of events) {
    if (event.kind === "violation") {
      if (event.violationStatus !== "Open") continue
      const rows = classes.get(event.violationClass) ?? []
      rows.push(event)
      classes.set(event.violationClass, rows)
      continue
    }
    if (event.duplicate) continue
    const { reportedProblems } = summarizeHousing([event])
    for (const topic of tracked) {
      if (!reportedProblems[topic.key]) continue
      topic.reports.push(event)
      topic.months.add(event.date.slice(0, 7))
    }
    if (Object.values(reportedProblems).some(Boolean)) continue
    const key =
      event.major === "WATER LEAK"
        ? "WATER LEAK"
        : event.minor && event.minor !== "N/A"
          ? event.minor
          : event.major || "OTHER"
    const name =
      key === "WATER LEAK"
        ? "Water leaks"
        : key === "CEILING"
          ? "Ceiling condition"
          : key.slice(0, 1) + key.slice(1).toLowerCase()
    if (!other.has(key))
      other.set(key, {
        key,
        name,
        tip: key === "WATER LEAK" ? "Ask where leaks occurred and when they were repaired." : "",
        reports: [],
        months: new Set(),
      })
    const group = other.get(key)!
    group.reports.push(event)
    group.months.add(event.date.slice(0, 7))
  }
  const priority = (code: string) => ({ C: 3, B: 2, A: 1 })[code] ?? 0
  const open = [...classes].sort(([a], [b]) => priority(b) - priority(a) || a.localeCompare(b))
  const problems = [...tracked, ...other.values()]
  problems.sort((a, b) => b.reports.length - a.reports.length || b.months.size - a.months.size)
  const tips: string[] = problems.filter((p) => p.reports.length && p.tip).map((p) => p.tip)
  if (open.length)
    tips.unshift("Ask which violations have been corrected and request the repair dates.")
  if (!tips.length) tips.push("Ask how to request repairs and who handles emergencies after hours.")
  return { open, problems, tips: tips.slice(0, 3) }
}

/** Link each summary count to exactly the records used to calculate it. */
export function renderRenterSummary(
  events: HpdEvent[],
  show: (label: string, rows: HpdEvent[]) => void,
) {
  const { open, problems, tips } = renterSummary(events)
  const summary = document.createElement("div")
  summary.className = "renter-summary"
  const highlights = document.createElement("div")
  const details = document.createElement("details")
  const toggle = document.createElement("summary")
  toggle.textContent = "Viewing tips & counting notes"
  const breakdown = document.createElement("div")
  breakdown.className = "housing-breakdown"
  details.append(toggle, breakdown)
  summary.append(highlights, details)
  function group(title: string) {
    const block = document.createElement("div")
    const heading = document.createElement("h3")
    heading.textContent = title
    block.append(heading)
    breakdown.append(block)
    return block
  }
  function row(name: string, detail: string, records: HpdEvent[], title: string) {
    const button = document.createElement("button")
    button.type = "button"
    button.title = detail
    const count = document.createElement("b")
    count.textContent = records.length.toLocaleString("en-US")
    button.setAttribute(
      "aria-label",
      [name, detail, `${count.textContent} ${records.length === 1 ? "record" : "records"}`]
        .filter(Boolean)
        .join(", "),
    )
    button.append(name, count)
    button.onclick = () => show(title, records)
    button.disabled = !records.length
    return button
  }
  for (const problem of problems) {
    if (!problem.reports.length) continue
    const months = problem.months.size
    highlights.append(
      row(
        problem.name,
        `In ${months} ${months === 1 ? "month" : "months"}`,
        problem.reports,
        problem.key === "pests"
          ? "Pest reports"
          : problem.key === "WATER LEAK"
            ? "Water leak reports"
            : problem.name,
      ),
    )
  }
  if (!highlights.childElementCount)
    highlights.textContent = "No unflagged problems reported in this period."
  if (open.length) {
    const heading = document.createElement("h3")
    heading.textContent = "Violations marked open by HPD"
    highlights.append(heading)
  }
  for (const [code, records] of open) {
    const severity = violationSeverity(code)
    const item = row(`Class ${code}`, severity, records, `Open Class ${code} violations`)
    const badge = document.createElement("i")
    badge.className = "bullet"
    badge.style.setProperty(
      "--route",
      code === "C" ? "#bf241b" : code === "B" ? "#a74b00" : "#545454",
    )
    badge.textContent = code
    item.firstChild!.textContent = severity[0]!.toUpperCase() + severity.slice(1)
    item.prepend(badge)
    highlights.append(item)
    const falseCertifications = records.filter(
      (event) => event.kind === "violation" && event.currentStatus === "FALSE CERTIFICATION",
    )
    if (falseCertifications.length) {
      const status = document.createElement("button")
      status.className = "hpd-status"
      status.textContent = `HPD listed “False certification” on ${falseCertifications.length} ${falseCertifications.length === 1 ? "violation" : "violations"}`
      status.onclick = () => show(`Class ${code} · False certification`, falseCertifications)
      highlights.append(status)
    }
  }
  const note = document.createElement("p")
  note.textContent = open.length
    ? "HPD status at collection. Repairs may have happened since."
    : "No violations from this period were marked open in the HPD records."
  summary.insertBefore(note, details)
  const reports = group("Counting notes")
  const caption = document.createElement("p")
  const missing = problems.filter((p) => !p.reports.length).map((p) => p.name.toLowerCase())
  caption.textContent =
    (missing.length ? `No reports for: ${missing.join(", ")}. ` : "") +
    "One complaint can list several problems. Issue counts exclude flagged duplicates. A combined heat and hot water report appears in both categories."
  reports.append(caption)
  const visit = group("At the viewing")
  const list = document.createElement("ul")
  for (const tip of tips) {
    const li = document.createElement("li")
    li.textContent = tip
    list.append(li)
  }
  visit.append(list)
  return summary
}
