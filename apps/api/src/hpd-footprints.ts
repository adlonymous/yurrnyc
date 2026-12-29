import type { HpdEvent } from "./hpd-events"

/** One row per covered BIN. Keep linked zeroes distinct from absent or ambiguous links. */
export type FootprintCounts = [
  bin: number,
  complaints: number,
  violations: number,
  problems: number,
  open: number,
  excluded: number,
]

/** Preserve HPD filing identities across multiple problems and archive parts. */
export function footprintCounts(
  bin: string,
  events: HpdEvent[],
  start: string,
  end: string,
  excluded: number,
): FootprintCounts {
  const complaints = new Set<string>(),
    violations = new Set<string>()
  let problems = 0,
    open = 0
  for (const event of events) {
    // A blank event BIN inherits the verified HPD building ID link, as in housing_conditions.
    if (event.bin && event.bin !== bin) throw new Error("HPD footprint BIN mismatch")
    if (event.date < start || event.date >= end) continue
    if (event.kind === "problem") {
      complaints.add(event.complaintId)
      problems++
    } else if (!violations.has(event.sourceId)) {
      violations.add(event.sourceId)
      if (event.violationStatus === "Open") open++
    }
  }
  return [Number(bin), complaints.size, violations.size, problems, open, excluded]
}

/** Midrank among NYC buildings with positive counts, with one vote per BIN. */
export function footprintRanks(rows: FootprintCounts[], column: 1 | 2) {
  const histogram = new Map<number, number>()
  let population = 0
  for (const row of rows) {
    const count = row[column]
    if (count > 0) {
      histogram.set(count, (histogram.get(count) ?? 0) + 1)
      population++
    }
  }
  const ranks = new Map<number, number>()
  let below = 0
  for (const [count, tied] of [...histogram].sort(([a], [b]) => a - b)) {
    ranks.set(count, Math.max(1, Math.ceil((100 * (below + tied / 2)) / population)))
    below += tied
  }
  return { population, ranks }
}
