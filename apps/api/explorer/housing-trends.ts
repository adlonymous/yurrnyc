import {
  summarizeHousing,
  violationSeverity,
  type housingTrends,
  type HpdEvent,
} from "../src/hpd-events"

type TrendsPage = {
  query: { snapshotId: string }
  queryId: string
  trends: ReturnType<typeof housingTrends>
  evidence: HpdEvent[]
  total: number
  nextCursor: string | null
  warnings: string[]
  resolution: { registerStatus: string; excludedBinConflictsInSnapshot: number }
}
const labels = { heat: "Heat", hotWater: "Hot water", mold: "Mold", pests: "Pests" }
const period = { fromInclusive: "2023-12-01", toExclusive: "2026-12-01" }

function text<K extends keyof HTMLElementTagNameMap>(tag: K, value: string) {
  const node = document.createElement(tag)
  node.textContent = value
  return node
}

function describeRecord(event: HpdEvent) {
  const date = event.date.slice(0, 10)
  if (event.kind === "problem")
    return `${date} · Problem ${event.sourceId} (${event.problemStatus}) · ${event.minor}: ${event.code} · Complaint ${event.complaintId} (${event.complaintStatus})${event.duplicate ? " · Flagged duplicate" : ""}`
  const correction = event.newCorrectByDate ?? event.originalCorrectByDate
  const certification = event.newCertifyByDate ?? event.originalCertifyByDate
  return [
    `${date} · Violation ${event.sourceId} · Class ${event.violationClass} (${violationSeverity(event.violationClass)})`,
    `${event.violationStatus} · ${event.currentStatus} ${event.statusDate.slice(0, 10)}`,
    `Correct by: ${correction?.slice(0, 10) ?? "unlisted"}`,
    `Certify by: ${certification?.slice(0, 10) ?? "unlisted"}`,
    `Certified: ${event.certifiedDate?.slice(0, 10) ?? "unlisted"}`,
  ].join(" · ")
}

/** Load the fixed three-year HPD comparison independently of the map's date controls. */
export function renderHousingTrends(
  target: HTMLElement,
  origin: { address: string; addressVersion?: string; addressPointId?: string },
  signal: AbortSignal,
  snapshotId?: string,
) {
  const details = document.createElement("details")
  details.className = "housing-trends"
  const content = document.createElement("div")
  const status = text("p", "")
  status.setAttribute("role", "status")
  details.append(text("summary", "Three years of HPD records"), status, content)
  target.replaceChildren(details)

  async function request(body: object) {
    const response = await fetch("/v1/investigations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    })
    const data = (await response.json()) as TrendsPage & { error?: string }
    if (!response.ok) {
      if (data.error === "Outside HPD coverage")
        return "This HPD snapshot doesn’t cover all three years."
      if (data.error === "HPD building link unresolved")
        return "HPD couldn’t link this address to a single registered building."
      if (response.status === 404 && snapshotId) return "The pinned HPD snapshot is unavailable."
      throw new Error("HPD trends unavailable")
    }
    return data
  }

  function render(first: TrendsPage) {
    const { winters, recurring, violationClasses } = first.trends
    const records = document.createElement("div")
    const rows = [...first.evidence]
    let cursor = first.nextCursor
    let selection = 0
    function drill(label: string, count: number, match: (event: HpdEvent) => boolean) {
      const button = text("button", label)
      button.type = "button"
      button.onclick = () => {
        const current = ++selection
        const heading = text(
          "b",
          `${label} · ${count.toLocaleString("en-US")} ${count === 1 ? "record" : "records"}`,
        )
        heading.tabIndex = -1
        const list = document.createElement("div")
        const feedback = text("p", "")
        feedback.setAttribute("role", "status")
        const more = text("button", "Show more records")
        more.type = "button"
        records.replaceChildren(heading, list, feedback, more)
        heading.focus()
        let index = 0,
          shown = 0
        async function load() {
          more.disabled = true
          feedback.textContent = "Loading records…"
          const limit = Math.min(count, shown + 10)
          try {
            while (shown < limit) {
              if (index === rows.length) {
                if (!cursor) throw new Error("HPD evidence incomplete")
                const next = await request({ ...first.query, cursor })
                if (signal.aborted || current !== selection) return
                if (
                  typeof next === "string" ||
                  next.queryId !== first.queryId ||
                  !next.evidence.length
                )
                  throw new Error("HPD evidence page mismatch")
                rows.push(...next.evidence)
                cursor = next.nextCursor
              }
              const event = rows[index++]!
              if (match(event)) {
                list.append(text("p", describeRecord(event)))
                shown++
              }
            }
            feedback.textContent = `Showing ${shown} of ${count}`
            more.hidden = shown === count
            more.textContent = "Show more records"
          } catch {
            if (!signal.aborted) {
              feedback.textContent = "Couldn’t load more HPD records."
              more.textContent = "Try again"
            }
          } finally {
            more.disabled = false
          }
        }
        more.onclick = load
        void load()
      }
      return button
    }
    status.textContent = "Dec 2023 through Nov 2026, regardless of map dates."
    if (!first.total)
      content.append(text("p", "No linked HPD records for this building in these three years."))
    else {
      const table = document.createElement("table")
      table.createCaption().textContent = "Problems reported in winter (Dec–Feb)"
      const header = table.createTHead().insertRow()
      header.append(
        text("th", "Topic"),
        ...winters.map((w) =>
          text("th", `${w.fromInclusive.slice(0, 4)}–${w.toExclusive.slice(2, 4)}`),
        ),
      )
      const body = table.createTBody()
      for (const topic of Object.keys(labels) as (keyof typeof labels)[]) {
        const row = body.insertRow()
        row.append(text("th", labels[topic]))
        for (const winter of winters) {
          const count = winter.reportedProblems[topic]
          const cell = row.insertCell()
          if (!count) {
            cell.textContent = "0"
            continue
          }
          const label = `${labels[topic]} · Winter ${winter.fromInclusive.slice(0, 4)}–${winter.toExclusive.slice(2, 4)}`
          const button = drill(
            label,
            count,
            (e) =>
              e.date >= winter.fromInclusive &&
              e.date < winter.toExclusive &&
              summarizeHousing([e]).reportedProblems[topic] > 0,
          )
          button.textContent = String(count)
          button.setAttribute(
            "aria-label",
            `${label}: ${count} ${count === 1 ? "report" : "reports"}`,
          )
          cell.append(button)
        }
      }
      content.append(
        table,
        text(
          "p",
          recurring.length
            ? `Reported in multiple winters: ${recurring.map((t) => labels[t]).join(", ")}.`
            : "None of these topics appeared in multiple winters.",
        ),
        text("p", "Counts exclude flagged duplicates. One report can cover multiple topics."),
      )
      content.append(text("b", "Violations across all three years"))
      if (!violationClasses.length) content.append(text("p", "No linked violations."))
      for (const item of violationClasses) {
        const label = `Class ${item.violationClass} · ${item.severity}`
        content.append(
          drill(
            label,
            item.total,
            (e) => e.kind === "violation" && e.violationClass === item.violationClass,
          ),
          text(
            "p",
            `${item.total} total · ${item.open} marked open · ${item.certified} with a certification date`,
          ),
        )
      }
      content.append(
        text(
          "p",
          "Status reflects the snapshot. Deadlines, certification and closure don’t confirm repairs.",
        ),
        drill("All three years", first.total, () => true),
        records,
      )
    }
    const { registerStatus, excludedBinConflictsInSnapshot } = first.resolution
    if (registerStatus !== "Active")
      content.append(text("p", `HPD registration: ${registerStatus}.`))
    if (excludedBinConflictsInSnapshot)
      content.append(
        text(
          "p",
          `Excluded across this snapshot: ${excludedBinConflictsInSnapshot} records with conflicting building identifiers.`,
        ),
      )
    const source = document.createElement("details")
    source.append(
      text("summary", "Pinned HPD query"),
      ...first.warnings.map((warning) => text("p", warning)),
      text("pre", JSON.stringify(first.query, null, 2)),
    )
    content.append(source)
  }
  async function load() {
    status.textContent = "Loading three years of HPD records…"
    content.replaceChildren()
    try {
      const first = await request({
        city: "us-ny-nyc",
        capability: "housing_conditions",
        area: { origin },
        period,
        snapshotId,
      })
      if (signal.aborted) return
      if (typeof first === "string") status.textContent = first
      else if (!first.trends)
        status.textContent = "This HPD snapshot doesn’t cover all three years."
      else render(first)
    } catch {
      if (signal.aborted) return
      status.textContent = "Couldn’t load three years of HPD records."
      const retry = text("button", "Try again")
      retry.type = "button"
      retry.onclick = load
      content.replaceChildren(retry)
    }
  }
  details.ontoggle = () => {
    if (details.open && !signal.aborted && !status.textContent) void load()
  }
}
