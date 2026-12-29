import type { PropertyResult } from "../src/properties"

const ownership: Record<string, string> = {
  C: "City",
  M: "City and private",
  O: "Public authority, state or federal",
  P: "Private",
  X: "Fully tax-exempt; owner type uncertain",
}
function text<K extends keyof HTMLElementTagNameMap>(tag: K, value: string) {
  const element = document.createElement(tag)
  element.textContent = value
  return element
}

function propertyDetails(data: PropertyResult) {
  const { lot, registration, snapshot } = data
  const panel = document.createElement("details")
  panel.className = "property-facts"
  panel.append(text("summary", "Building facts and management"))
  const source = (dataset: string, label: string) => {
    const file = snapshot.files.find((f) => f.dataset === dataset)!
    const link = text("a", label)
    link.href = `https://data.cityofnewyork.us/d/${dataset}`
    link.target = "_blank"
    link.rel = "noopener noreferrer"
    const note = document.createElement("p")
    const date = file.updatedAt.slice(0, 10)
    const time = text("time", `Updated ${date}`)
    time.dateTime = date
    note.append(link, " ", time)
    panel.append(note)
    return date
  }
  const facts = () => {
    const list = document.createElement("dl")
    panel.append(list)
    return (label: string, value: string | number | null) => {
      const row = document.createElement("div")
      row.append(text("dt", label), text("dd", String(value ?? "Unknown")))
      list.append(row)
    }
  }
  source("64uk-42ks", `NYC Planning · PLUTO ${snapshot.plutoVersion}`)
  if (lot) {
    const row = facts()
    row(
      "Year built",
      lot.yearBuilt
        ? `${lot.yearBuilt} (about ${lot.approximateAgeYears} ${lot.approximateAgeYears === 1 ? "year" : "years"} in ${lot.ageAsOfYear})`
        : null,
    )
    row("Residential units", lot.residentialUnits)
    row("Total units", lot.totalUnits)
    row("Building class", lot.buildingClass)
    if (lot.ownerType) row("Ownership", ownership[lot.ownerType] ?? `Code ${lot.ownerType}`)
    row("Lot owner", lot.ownerOrganization ?? "No organization shown")
    const count =
      lot.buildings === null
        ? ""
        : ` (${lot.buildings} ${lot.buildings === 1 ? "building" : "buildings"})`
    panel.append(
      text(
        "p",
        `PLUTO describes tax lot ${data.bbl}${count}. The year is approximate and unit counts cover the entire lot.`,
      ),
    )
  } else panel.append(text("p", data.lotIssue!))
  const updated = source("tesw-yqqr", "HPD registrations")
  source("feu5-w2e2", "HPD registration contacts")
  if (registration) {
    const row = facts()
    row("Registered owner", registration.corporateOwners.join("; ") || "No organization shown")
    row("Managing agent", registration.agents.join("; ") || "No organization shown")
    row("Last filed", registration.registered)
    row("End date", registration.ends)
    if (registration.ends && registration.ends < updated)
      panel.append(text("p", "The listed registration ended before HPD’s update."))
    panel.append(
      text(
        "p",
        `Registration ${registration.registrationId} matches BIN ${data.resolution.bin} and lot ${registration.bbl}. These filings may be outdated.`,
      ),
    )
  } else panel.append(text("p", data.registrationIssue!))
  panel.append(
    text(
      "p",
      "Only organizations with recognized legal suffixes appear. These records cannot confirm current ownership or management.",
    ),
  )
  return panel
}

/** Return the property release for replay alongside the selected address point. */
export async function renderProperties(
  target: HTMLElement,
  summary: HTMLElement,
  origin: { address: string; addressVersion?: string; addressPointId?: string },
  signal: AbortSignal,
  snapshotId?: string,
  onLot?: (bbl: string) => void,
): Promise<string | undefined> {
  if (signal.aborted) return
  summary.replaceChildren()
  target.replaceChildren(text("p", "Loading building facts…"))
  try {
    const response = await fetch("/v1/properties", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ origin, snapshotId }),
      signal,
    })
    if (!response.ok) throw new Error("Property lookup failed")
    const data = (await response.json()) as PropertyResult
    if (signal.aborted) return
    target.replaceChildren(propertyDetails(data))
    const lot = data.lot
    if (lot) {
      if (data.bbl) onLot?.(data.bbl)
      const units = lot.residentialUnits
      summary.textContent = [
        lot.yearBuilt ? `Built c. ${lot.yearBuilt}` : "",
        lot.yearBuilt && lot.yearBuilt < new Date().getFullYear()
          ? `About ${new Date().getFullYear() - lot.yearBuilt} years old`
          : "",
        units === null
          ? ""
          : `${units.toLocaleString("en-US")} ${units === 1 ? "home" : "homes"}${lot.buildings === 1 ? "" : " on lot"}`,
        lot.buildings && lot.buildings > 1 ? `${lot.buildings} buildings` : "",
      ]
        .filter(Boolean)
        .join(" · ")
    }
    return data.query.snapshotId
  } catch {
    if (!signal.aborted)
      target.replaceChildren(
        text(
          "p",
          snapshotId ? "Saved building facts are unavailable." : "Building facts are unavailable.",
        ),
      )
  }
}
