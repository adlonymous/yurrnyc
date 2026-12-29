import type { InvestigationRecord } from "./investigation-agent"

/** NYC local calendar date, preserving agency dates across browser time zones. */
export function evidenceDate(item: InvestigationRecord) {
  return (
    "date" in item ? item.date : "createdAt" in item ? item.createdAt : item.inspectedAt
  ).slice(0, 10)
}

/** The explorer selects complete months; include months with no matching records. */
export function monthlyEvidence(
  items: InvestigationRecord[],
  period: { fromInclusive: string; toExclusive: string },
) {
  const counts = new Map<string, number>()
  const cursor = new Date(period.fromInclusive)
  while (cursor.toISOString().slice(0, 10) < period.toExclusive) {
    counts.set(cursor.toISOString().slice(0, 7), 0)
    cursor.setUTCMonth(cursor.getUTCMonth() + 1)
  }
  for (const item of items) {
    const key = evidenceDate(item).slice(0, 7)
    if (counts.has(key)) counts.set(key, counts.get(key)! + 1)
  }
  return [...counts].map(([key, total]) => ({
    key,
    total,
    label: new Date(`${key}-01`).toLocaleDateString("en-US", {
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    }),
  }))
}

/** Mini charts share the same monthly buckets and use a per-series scale. */
export function activityChart(
  months: ReturnType<typeof monthlyEvidence>,
  color: string,
  select?: (month: string) => void,
) {
  const chart = document.createElement("div")
  chart.className = select ? "timeline" : "spark"
  chart.style.setProperty("--series", color)
  if (!select) chart.setAttribute("aria-hidden", "true")
  const peak = Math.max(1, ...months.map((m) => m.total))
  for (const { key, label, total } of months) {
    const column = document.createElement(select ? "button" : "span")
    const bar = document.createElement("i")
    bar.style.height = total ? `${Math.max(5, (100 * total) / peak)}%` : "2px"
    if (!total) bar.className = "empty"
    column.title = `${label}: ${total.toLocaleString("en-US")} ${total === 1 ? "record" : "records"}`
    column.append(bar)
    if (select) {
      column.dataset.month = key
      column.setAttribute("aria-label", column.title)
      column.setAttribute("aria-pressed", "false")
      column.onclick = () => select(key)
      const caption = document.createElement("span")
      caption.textContent = label.slice(0, 3)
      const value = document.createElement("b")
      value.textContent = total >= 10000 ? `${Math.round(total / 1000)}k` : String(total)
      column.append(value, caption)
    }
    chart.append(column)
  }
  return chart
}
