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
  const problems = topics.map(([key, name, tip]) => ({
    key,
    name,
    tip,
    reports: [] as HpdEvent[],
    months: new Set<string>(),
  }))
  for (const event of events) {
    if (event.kind === "violation") {
      if (event.violationStatus !== "Open") continue
      const rows = classes.get(event.violationClass) ?? []
      rows.push(event)
      classes.set(event.violationClass, rows)
      continue
    }
    const { reportedProblems } = summarizeHousing([event])
    for (const topic of problems) {
      if (!reportedProblems[topic.key]) continue
      topic.reports.push(event)
      topic.months.add(event.date.slice(0, 7))
    }
  }
  const priority = (code: string) => ({ C: 3, B: 2, A: 1 })[code] ?? 0
  const open = [...classes].sort(([a], [b]) => priority(b) - priority(a) || a.localeCompare(b))
  problems.sort((a, b) => b.months.size - a.months.size || b.reports.length - a.reports.length)
  const tips: string[] = problems.filter((p) => p.reports.length).map((p) => p.tip)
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
  function group(title: string) {
    const block = document.createElement("div")
    const heading = document.createElement("h3")
    heading.textContent = title
    block.append(heading)
    summary.append(block)
    return block
  }
  function row(name: string, detail: string, records: HpdEvent[], title: string) {
    const button = document.createElement("button")
    button.type = "button"
    const description = document.createElement("span")
    description.textContent = detail
    const count = document.createElement("b")
    count.textContent = records.length.toLocaleString("en-US")
    button.setAttribute(
      "aria-label",
      [name, detail, `${count.textContent} ${records.length === 1 ? "record" : "records"}`]
        .filter(Boolean)
        .join(", "),
    )
    button.append(name, description, count)
    button.onclick = () => show(title, records)
    button.disabled = !records.length
    return button
  }
  const violations = group("Violations marked open")
  for (const [code, records] of open) {
    const severity = violationSeverity(code)
    const item = row(`Class ${code}`, severity, records, `Open Class ${code} violations`)
    if (code === "C") item.className = "urgent"
    violations.append(item)
  }
  const note = document.createElement("p")
  note.textContent = open.length
    ? "Status when HPD records were collected. Repairs may have happened since."
    : "No violations from this period were marked open in the HPD records."
  violations.append(note)
  const reports = group("Reported problems")
  for (const { name, months, reports: rows } of problems) {
    reports.append(
      row(
        name,
        months.size ? `In ${months.size} ${months.size === 1 ? "month" : "months"}` : "",
        rows,
        `${name} reports`,
      ),
    )
  }
  const caption = document.createElement("p")
  caption.textContent =
    "One complaint can list several problems. Counts exclude flagged duplicates."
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
