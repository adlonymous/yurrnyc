import { readFileSync } from "node:fs"
import { parse } from "csv-parse/sync"
import bank from "../../catalog/evaluation/questions.json" with { type: "json" }
import listings from "../../catalog/evaluation/listings.json" with { type: "json" }
import files from "../../catalog/evaluation/sources/manifest.json" with { type: "json" }

const housing = bank.housing_conditions
const subjects = Object.keys(housing.subjects) as (keyof typeof housing.subjects)[]
/** Each prompt has an expected intent independent of the production planner. */
export const housingQuestions = Object.entries(housing.periods).flatMap(([period, from]) =>
  subjects.flatMap((subject) =>
    (["latest", "count"] as const).flatMap((mode) =>
      housing[mode].map((template, i) => ({
        text: template
          .replace("{topic}", housing.subjects[subject][i]!)
          .replace("{period}", period),
        subject,
        latest: mode === "latest",
        from: from ?? undefined,
      })),
    ),
  ),
)

type Row = Record<string, string>
/** Compute expected citations directly from agency columns, bypassing all Worker transforms. */
export function readHousingReference() {
  const rows: Row[] = files
    .slice(1)
    .flatMap(
      ({ file }) =>
        parse(readFileSync(`catalog/evaluation/sources/${file}`), { columns: true }) as Row[],
    )
  return (listing: (typeof listings)[number], from: string) => {
    const linked = rows.filter(
      (r) =>
        (r.building_id ?? r.buildingid) === listing.building &&
        (!r.bin || r.bin === listing.bin) &&
        (r.received_date ?? r.inspectiondate)! >= from &&
        (r.received_date ?? r.inspectiondate)! < "2026-12-01",
    )
    const problems = linked.filter((r) => r.problem_duplicate_flag === "N")
    const violations = linked.filter((r) => r.violationid)
    const evidence = {
      complaints: linked.filter((r) => r.problem_id),
      violations,
      open: violations.filter((r) => r.violationstatus === "Open"),
      heat: problems.filter((r) =>
        /^(NO HEAT( AND NO HOT WATER)?|HEAT ON IN SUMMER)$/.test(r.problem_code!),
      ),
      hotWater: problems.filter((r) =>
        /^(NO |NO HEAT AND NO |SCALDING )HOT WATER$/.test(r.problem_code!),
      ),
      mold: problems.filter((r) => r.minor_category === "MOLD"),
      pests: problems.filter((r) => r.minor_category === "PESTS"),
    }
    return new Map(
      subjects.map((subject) => {
        const matches = evidence[subject]
        return [
          subject,
          {
            count:
              subject === "complaints"
                ? new Set(matches.map((r) => r.complaint_id)).size
                : matches.length,
            latest: matches
              .map((r) => (r.received_date ?? r.inspectiondate)!.slice(0, 10))
              .sort()
              .at(-1),
            ids: matches
              .map((r) => (r.problem_id ? `problem:${r.problem_id}` : `violation:${r.violationid}`))
              .sort(),
          },
        ]
      }),
    )
  }
}
