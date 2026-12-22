import { serviceRequestTypes } from "../apps/api/src/service-requests.ts"
import { hpdSlices } from "./hpd-sources.ts"

/** Pull HPD cross-reference keys first, then the same four quarters of NYC 311. */
export function serviceRequestSlices() {
  const quarters = hpdSlices().filter((s) => s.dataset === "ygpa-z7cr")
  const allowed = serviceRequestTypes
    .map(
      ({ agency, types }) => `(agency='${agency}' AND complaint_type in ('${types.join("','")}'))`,
    )
    .join(" OR ")
  return [
    ...quarters.map((s) => ({
      ...s,
      fields: "unique_key",
      id: "unique_key",
      where: `${s.where} AND unique_key is not null`,
      file: `hpd-keys-${s.start}.csv`,
    })),
    ...quarters.map((s) => ({
      ...s,
      dataset: "erm2-nwe9",
      fields: "unique_key,created_date,agency,complaint_type,status,latitude,longitude",
      date: "created_date",
      id: "unique_key",
      where: `${s.where.replaceAll("received_date", "created_date")} AND (${allowed})`,
      file: `311-${s.start}.csv`,
    })),
  ]
}
