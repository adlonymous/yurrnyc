/** HPD event dates are NYC local dates. The register describes the retrieval date. */
export const hpdPeriod = { fromInclusive: "2025-12-01", toExclusive: "2026-12-01" }

/** Allowlist excludes apartment identifiers, narratives and personal details. */
export const hpdSources = [
  { dataset: "kj4p-ruqc", fields: "buildingid,bin,recordstatus", date: "", id: "buildingid" },
  {
    dataset: "ygpa-z7cr",
    fields:
      "problem_id,complaint_id,building_id,bin,received_date,major_category,minor_category,problem_code,problem_duplicate_flag,problem_status,complaint_status",
    date: "received_date",
    id: "problem_id",
  },
  {
    dataset: "wvxf-dwi5",
    fields:
      "violationid,buildingid,bin,inspectiondate,class,ordernumber,violationstatus,currentstatus,currentstatusdate",
    date: "inspectiondate",
    id: "violationid",
  },
]

/** Full bounded extracts avoid dropping rows that share an event timestamp. */
export function hpdSlices() {
  const dates = [
    hpdPeriod.fromInclusive,
    "2026-03-01",
    "2026-06-01",
    "2026-09-01",
    hpdPeriod.toExclusive,
  ]
  return hpdSources.flatMap((source) =>
    (source.date ? dates.slice(0, -1) : ["register"]).map((start, i) => ({
      ...source,
      start,
      end: dates[i + 1]!,
      file: `${source.dataset}-${start}.csv`,
      where: source.date
        ? `${source.date} >= '${start}' AND ${source.date} < '${dates[i + 1]}'`
        : "",
    })),
  )
}
