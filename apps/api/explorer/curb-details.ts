/** ParkNYC rules belong to one published block face, with separate vehicle schedules. */
export type MeterCurb = {
  street: string
  side: string
  from: string | null
  to: string | null
  zone: string
  rules: { vehicle: string; limit: string | null; hours: string | null; rates: string | null }[]
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, value: string, style = "") {
  const el = document.createElement(tag)
  el.textContent = value
  el.className = style
  return el
}
const sides: Record<string, string> = { N: "North", S: "South", W: "West", E: "East" }
function curbHeading(street: string, side: string, meter: boolean) {
  const head = node("div", "", "station-head")
  const heading = node("div", street)
  const direction = sides[side.toUpperCase()]
  heading.append(
    node(
      "small",
      `${direction ? direction + " side" : side} · ${meter ? "Metered parking" : "Parking signs"}`,
    ),
  )
  head.append(node("span", "P", "curb-symbol"), heading)
  return head
}
function curbFooter(meter: boolean) {
  const foot = node("div", "", "station-foot")
  const link = node("a", "NYC DOT ↗")
  link.href = `https://data.cityofnewyork.us/d/${meter ? "e7yp-wx55" : "nfid-uabd"}`
  link.target = "_blank"
  link.rel = "noreferrer"
  foot.append(meter ? "Check signs · No occupancy data" : "Check signs for exact limits", link)
  return foot
}
function streetName(value: string) {
  return value.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase())
}
/** Summarize only complete, recognized restrictions. Preserve exceptions verbatim. */
export function signSummary(description: string) {
  const clean = description
    .replace(/\s+\(SUPERSEDES [^)]+\)$/i, "")
    .replace(/\s+(?:<->|-->|<--)$/, "")
  const anytime = /^NO (STANDING|STOPPING|PARKING) ANYTIME$/i.exec(clean)
  if (anytime) return { title: `No ${anytime[1]!.toLowerCase()}`, hours: "Anytime" }
  const schedule =
    /^NO (PARKING|STANDING|STOPPING) (?:\(SANITATION BROOM SYMBOL\) )?((?:(?:MONDAY|TUESDAY|WEDNESDAY|THURSDAY|FRIDAY|SATURDAY|SUNDAY) )+)(\d{1,2}(?::\d\d)?[AP]M)-(\d{1,2}(?::\d\d)?[AP]M)$/i.exec(
      clean,
    )
  if (!schedule) return
  const [, rule, days, start, end] = schedule
  const time = (value: string) => value.replace(/([AP]M)$/i, " $1")
  return {
    title: `No ${rule!.toLowerCase()}`,
    hours: `${streetName(days!.trim()).split(" ").join(", ")} · ${time(start!)}–${time(end!)}`,
  }
}

/** Co-located DOT signs retain individual wording, arrows, codes and record IDs. */
export function appendParkingSign(box: HTMLElement, label: string, source: string) {
  const [category, description, street, side, code] = label.split(" · ")
  box.className = "city-popup transport-popup curb-popup"
  const location = `${street} · ${side}`
  if (box.dataset.curb !== location) {
    box.dataset.curb = location
    box.append(
      curbHeading(
        streetName(street ?? "Parking sign"),
        side?.replace(/ side$/, "") ?? "Side unknown",
        false,
      ),
    )
  }
  const row = node("div", "", "curb-rule")
  const summary = signSummary(description ?? "")
  row.append(
    node(
      "b",
      summary
        ? summary.title + (category === "Street cleaning" ? " · Street cleaning" : "")
        : category!,
    ),
  )
  const original = node("details", "")
  if (summary) {
    row.append(node("div", summary.hours, "curb-hours"))
    const arrow = description?.match(/<->|-->|<--/)?.[0]
    if (arrow)
      row.append(
        node(
          "small",
          `Sign arrow: ${arrow === "<->" ? "↔ both ways" : arrow === "-->" ? "→ right" : "← left"}`,
        ),
      )
  } else original.open = true
  original.append(
    node("summary", "Original sign wording"),
    node("p", description ?? label),
    node("small", [code, source].filter(Boolean).join(" · ")),
  )
  row.append(original)
  box.querySelector(".station-foot")?.remove()
  box.append(row, curbFooter(false))
}

/** Metered curb details describe posted pricing only, never availability or legality. */
export function meterCurbPopup(curb: MeterCurb) {
  const box = node("div", "", "city-popup transport-popup curb-popup meter-curb")
  box.append(curbHeading(curb.street, curb.side, true))
  const block = node("div", `ParkNYC ${curb.zone}`, "curb-block")
  if (curb.from && curb.to) block.append(node("div", `${curb.from} to ${curb.to}`))
  box.append(block)
  for (const rule of curb.rules) {
    const row = node("div", "", "curb-rule")
    row.append(node("b", rule.vehicle))
    if (rule.hours && rule.hours !== "N/A") row.append(node("div", rule.hours, "curb-hours"))
    if (rule.limit && rule.limit !== "N/A") row.append(node("div", `Limit: ${rule.limit}`))
    if (rule.rates && rule.rates !== "N/A")
      for (const rate of rule.rates.split(" / ")) {
        const price = node("div", "", "curb-rate")
        const match = /^(\$[\d.]+) (.+)$/.exec(rate)
        if (match) price.append(match[2]!, node("span", match[1]!))
        else price.textContent = rate
        row.append(price)
      }
    box.append(row)
  }
  box.append(curbFooter(true))
  return box
}
