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
export function hpdSlices(years = 1, includeOutcomes = false) {
  if (![1, 3, 4, 5].includes(years)) throw new Error("HPD years must be 1, 3, 4 or 5")
  const dates = Array.from({ length: years }, (_, i) => {
    const year = Number(hpdPeriod.toExclusive.slice(0, 4)) - years + i
    return [`${year}-12-01`, `${year + 1}-03-01`, `${year + 1}-06-01`, `${year + 1}-09-01`]
  }).flat()
  dates.push(hpdPeriod.toExclusive)
  return hpdSources.flatMap((source) =>
    (source.date ? dates.slice(0, -1) : ["register"]).map((start, i) => ({
      ...source,
      fields:
        years > 1 && source.dataset === "wvxf-dwi5"
          ? `${source.fields},originalcorrectbydate,newcorrectbydate,originalcertifybydate,newcertifybydate,certifieddate`
          : includeOutcomes && source.dataset === "ygpa-z7cr"
            ? `${source.fields},problem_status_date,status_description`
            : source.fields,
      start,
      end: dates[i + 1]!,
      file: `${source.dataset}-${start}.csv`,
      where: source.date
        ? `${source.date} >= '${start}' AND ${source.date} < '${dates[i + 1]}'`
        : "",
    })),
  )
}
