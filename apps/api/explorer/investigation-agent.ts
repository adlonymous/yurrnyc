import { summarizeHousing, type HpdEvent } from "../src/hpd-events.ts"
import type { ServiceRequest } from "../src/service-requests"

/** Uses only the evidence returned by the pinned investigation, including every page. */
export type InvestigationRecord =
  | HpdEvent
  | ({
      location: { latitude: number; longitude: number }
      distanceMeters: number
      sourceId: string
    } & (ServiceRequest | { inspectedAt: string; result?: string }))

/** DOHMH inspections include follow-up treatments as well as findings. */
export function inspectionNote(items: readonly InvestigationRecord[]) {
  const results = items.flatMap((i) => ("inspectedAt" in i && i.result ? [i.result] : []))
  if (!results.length)
    return "The extract has no inspection outcomes. It cannot confirm rats at the building."
  const failed = results.filter((r) => r.includes("Rat Activity")).length
  return `${failed} of ${results.length} nearby visits recorded a failure for rat activity. These findings don’t establish current conditions at this building.`
}
const subjects = {
  noise: "noise requests",
  illegal_parking: "illegal parking requests",
  sanitation: "sanitation requests",
  street_conditions: "street and sidewalk requests",
  rodents: "rodent inspections",
  heat: "heat reports",
  hotWater: "hot water reports",
  mold: "mold reports",
  pests: "pest reports",
  violations: "violations",
  open: "violations marked open",
  complaints: "distinct complaints",
}
type Subject = keyof typeof subjects
const patterns: [Subject, RegExp][] = [
  ["noise", /\b(noise|noisy|loud|quiet)\b/],
  ["illegal_parking", /\bparking\b/],
  ["sanitation", /\b(trash|garbage|sanitation|dumping)\b/],
  ["street_conditions", /\b(sidewalks?|street conditions?|potholes?)\b/],
  ["rodents", /\b(rats?|rodents?|inspections?)\b/],
  ["heat", /\b(heat|heating)\b/],
  ["hotWater", /\bhot water\b/],
  ["mold", /\bmou?ld\b/],
  ["pests", /\b(pests?|roaches|cockroaches|mice)\b/],
  ["violations", /\b(violations?|citations?)\b/],
]

/** Session context remembers a subject, never a count from a previous query. */
export function planQuestion(question: string, previous?: Subject) {
  const text = question.trim().toLowerCase()
  const matches = patterns.filter(([, test]) => test.test(text)).map(([key]) => key)
  const latest = /\b(latest|last|recent|newest|when)\b/.test(text)
  const open = /\b(open|unresolved|outstanding)\b/.test(text)
  const radius = text.match(/\b(\d+)\s*(?:m|met(?:er|re)s?)\b/)
  const meters = radius ? Number(radius[1]) : undefined
  const decline = (message: string) => ({ message }) as const
  if (/\b(closed|resolved|fixed|repaired|dismissed|corrected)\b/.test(text))
    return decline(
      "I can show all HPD violations or those marked open. The records cannot establish whether a repair was completed.",
    )
  if (/\b(at|near|around|for)\s+\d+\s+(?!m\b|meters?\b|metres?\b|months?\b)[a-z]/.test(text))
    return decline("Use the address search to switch buildings before asking about that location.")
  const from = /\bnov(ember)?( 2026)?\b/.test(text)
    ? "2026-11-01"
    : /\b(last|past) 3 months\b/.test(text)
      ? "2026-09-01"
      : /\b(last|past) 6 months\b/.test(text)
        ? "2026-06-01"
        : /\b(full year|all 12 months)\b/.test(text)
          ? "2025-12-01"
          : undefined
  if (
    /\b(safe|safety|crime|rent|price|availability|available|vacancies|schools?|subway|parks?|compare|today|currently|yesterday|tomorrow|last (week|month|year)|jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|jun(e)?|jul(y)?|aug(ust)?|sept?(ember)?|oct(ober)?|dec(ember)?|miles?|feet|blocks?)\b/.test(
      text,
    ) ||
    /\b20\d\d\b/.test(text.replace(/\bnov(ember)? 2026\b/, "")) ||
    (!from && /\b(days?|weeks?|months?|years?)\b/.test(text))
  )
    return decline(
      "I can only summarize reports and inspections for the selected dates. Use the date menu to change the period.",
    )
  if (meters !== undefined && ![100, 250, 500].includes(meters))
    return decline("Choose 100, 250 or 500 meters.")
  if (matches.length > 1)
    return decline("Please ask about one topic at a time so I can link the right records.")
  let subject = matches[0]
  if (!subject && /\bcomplaints?\b/.test(text) && !/\b311\b/.test(text)) subject = "complaints"
  if (!subject && (latest || open || radius || from || /\b(those|them|these|and now)\b/.test(text)))
    subject = previous
  if (!subject)
    return decline(
      "Try asking about noise, illegal parking, sanitation, sidewalks, rodent inspections, HPD complaints, heat, hot water, mold, pests or violations.",
    )
  if (open) {
    if (subject !== "violations" && subject !== "open")
      return decline("I can filter open status for HPD violations only.")
    subject = "open"
  }
  const source =
    subject === "rodents"
      ? "rodent_inspections"
      : ["noise", "illegal_parking", "sanitation", "street_conditions"].includes(subject)
        ? "service_requests"
        : "housing_conditions"
  if (source === "housing_conditions" && meters !== undefined)
    return decline(
      "HPD records cover the selected building only. Ask about a nearby 311 topic or rodent inspections for a radius search.",
    )
  return {
    subject,
    latest: latest && !/\blast [36] months\b/.test(text),
    source,
    meters,
    from,
  } as const
}

type Plan = Exclude<ReturnType<typeof planQuestion>, { message: string }>
function eventDate(row: InvestigationRecord) {
  return ("date" in row ? row.date : "createdAt" in row ? row.createdAt : row.inspectedAt).slice(
    0,
    10,
  )
}
function matchesSubject(row: InvestigationRecord, subject: Subject) {
  if ("inspectedAt" in row) return subject === "rodents"
  if ("topic" in row) return row.topic === subject
  if (row.kind === "violation")
    return subject === "violations" || (subject === "open" && row.violationStatus === "Open")
  if (subject === "complaints") return true
  if (subject === "heat" || subject === "hotWater" || subject === "mold" || subject === "pests")
    return summarizeHousing([row]).reportedProblems[subject] === 1
  return false
}

/** Return the exact source rows supporting the answer; count complaints by agency ID. */
export function answerQuestion(plan: Plan, evidence: InvestigationRecord[]) {
  const { subject, source } = plan
  const items = evidence.filter((row) => matchesSubject(row, subject))
  const total =
    subject === "complaints"
      ? new Set(items.map((r) => ("complaintId" in r ? r.complaintId : undefined))).size
      : items.length
  const latest = items.reduce((day, row) => (eventDate(row) > day ? eventDate(row) : day), "")
  const title = subjects[subject]
  const scope =
    source === "housing_conditions"
      ? "HPD records for this building show"
      : source === "service_requests"
        ? "Nearby 311 records show"
        : "Health Department records show"
  const note =
    source === "service_requests"
      ? subject === "illegal_parking"
        ? "Requests don’t measure parking availability. Several can describe the same incident."
        : "Multiple requests can refer to one incident. They don’t establish conditions at this building."
      : source === "rodent_inspections"
        ? inspectionNote(items)
        : subject === "open" || subject === "violations"
          ? "Status was recorded at extraction. Older violations may still be open."
          : subject === "complaints"
            ? "A complaint can include several problems. Reports do not confirm current conditions."
            : "Flagged duplicates are excluded. Reports do not confirm current conditions."
  const mostRecent = plan.latest && latest ? ` Most recent date: ${latest}.` : ""
  if (plan.latest) items.sort((a, b) => eventDate(b).localeCompare(eventDate(a)))
  const noun =
    total !== 1 ? title : subject === "open" ? "violation marked open" : title.slice(0, -1)
  return {
    title,
    items,
    text: `${scope} ${total.toLocaleString("en-US")} ${noun}.${mostRecent} ${note}`,
  }
}
