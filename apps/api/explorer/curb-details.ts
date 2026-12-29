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
  foot.append("Check signs and suspensions", link)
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
    .replace(/(?:MOON & STARS \(SYMBOLS\)|W\/ \(MOON\/STARS SYMBOLS\)) /g, "")
    .replace(/\bMIDNIGHT\b/g, "12AM")
    .replace(/\bNOON\b/g, "12PM")
  const time = (value: string) => value.replace(/([AP]M)$/i, " $1")
  const meter = /^(\d+) HMP (\d{1,2}(?::\d\d)?[AP]M)-(\d{1,2}(?::\d\d)?[AP]M) EXCEPT SUNDAY$/.exec(
    clean,
  )
  if (meter)
    return {
      title: "Metered parking",
      hours: `Monday-Saturday · ${time(meter[2]!)}–${time(meter[3]!)}`,
      limit: `${meter[1]} hour${meter[1] === "1" ? "" : "s"}`,
    }
  if (
    /^BUS STOP SIGN \(BUS & HANDICAP SYMBOLS\) NO STANDING (W\/ SINGLE ARROW|<----->)$/.test(clean)
  )
    return { title: "No standing at bus stop", hours: "Anytime" }
  const anytime = /^NO (STANDING|STOPPING|PARKING) ANYTIME$/i.exec(clean)
  if (anytime) return { title: `No ${anytime[1]!.toLowerCase()}`, hours: "Anytime" }
  const schedule =
    /^NO (PARKING|STANDING|STOPPING) (?:\(SANITATION BROOM SYMBOL\) )?((?:(?:MONDAY|TUESDAY|WEDNESDAY|THURSDAY|FRIDAY|SATURDAY|SUNDAY)[ -])+)(\d{1,2}(?::\d\d)?[AP]M)-(\d{1,2}(?::\d\d)?[AP]M)$/i.exec(
      clean,
    )
  if (!schedule) return
  const [, rule, days, start, end] = schedule
  return {
    title: `No ${rule!.toLowerCase()}`,
    hours: `${streetName(days!.trim()).split(" ").join(", ")} · ${time(start!)}–${time(end!)}`,
  }
}

const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const localClock = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "long",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
})

function clockMinutes(value: string) {
  const match = /^(1[0-2]|[1-9])(?::([0-5]\d))? ?(AM|PM)$/i.exec(value)
  if (!match) return
  return (
    ((Number(match[1]) % 12) + (match[3]!.toUpperCase() === "PM" ? 12 : 0)) * 60 +
    Number(match[2] ?? 0)
  )
}

/** Check published weekly parking hours in NYC. Unknown schedules never imply free parking. */
export function parkingHoursActive(hours: string | null, now: Date) {
  if (hours === "Anytime") return true
  if (!hours) return
  const parts = localClock.formatToParts(now)
  const part = (type: string) => parts.find((p) => p.type === type)!.value
  const today = weekdays.indexOf(part("weekday"))
  const minutes = Number(part("hour")) * 60 + Number(part("minute"))
  let active = false
  for (const period of hours.replace(" · ", " ").split(/(?<=[AP]M),\s*/)) {
    const match = /^([a-zA-Z, -]+) (\d[\d:]* ?[AP]M)[–-](\d[\d:]* ?[AP]M)$/.exec(period)
    if (!match) return
    const start = clockMinutes(match[2]!),
      end = clockMinutes(match[3]!)
    if (start === undefined || end === undefined || start === end) return
    const day = minutes < end && end < start ? (today + 6) % 7 : today
    for (const range of match[1]!.split(", ")) {
      const days = range.split("-").map((d) => weekdays.indexOf(d))
      if (days.length > 2 || days.includes(-1)) return
      const first = days[0]!,
        last = days.at(-1)!
      const applies = first <= last ? day >= first && day <= last : day >= first || day <= last
      if (
        applies &&
        (start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end)
      )
        active = true
    }
  }
  return active
}

// Nearby results can be created long before the driver opens or reopens the popup.
function parkingStatus(answer: (now: Date) => string) {
  if (!customElements.get("parking-status")) {
    customElements.define(
      "parking-status",
      class extends HTMLElement {
        timer?: number
        connectedCallback() {
          const update = () => {
            this.dispatchEvent(new Event("refresh"))
            this.timer = window.setTimeout(update, 60000 - (Date.now() % 60000))
          }
          update()
        }
        disconnectedCallback() {
          window.clearTimeout(this.timer)
        }
      },
    )
  }
  const status = document.createElement("parking-status")
  status.setAttribute("aria-live", "polite")
  status.addEventListener("refresh", () => {
    const text = answer(new Date())
    if (status.textContent !== text) status.textContent = text
  })
  return status
}

function curbFact(label: string, value: string) {
  const fact = node("div", "", "curb-fact")
  fact.append(node("span", label), node("span", value))
  return fact
}

type PoleSign = {
  category: string
  description: string
  summary: ReturnType<typeof signSummary>
  arrow: string | undefined
}
const poleSigns = new WeakMap<HTMLElement, PoleSign[]>()

function poleStatus(signs: PoleSign[], now: Date) {
  if (!signs.length) return "Payment location only"
  const active = signs.filter((s) => s.summary && parkingHoursActive(s.summary.hours, now))
  const ban = active.find((s) => !s.summary?.limit)
  if (ban) return ban.summary!.title + (ban.summary!.hours === "Anytime" ? " at any time" : " now")
  if (signs.some((s) => !s.summary || parkingHoursActive(s.summary.hours, now) === undefined))
    return "Additional restrictions may apply"
  if (new Set(signs.map((s) => s.arrow)).size > 1) return "Rules vary by direction"
  if (active.length) return "Metered hours now"
  return signs.some((s) => s.summary?.limit)
    ? "Outside posted meter hours"
    : "Outside posted restrictions"
}

/** Co-located DOT signs retain individual wording, arrows, codes and record IDs. */
export function appendParkingSign(box: HTMLElement, label: string, source: string) {
  const [category, description, street, side, code] = label.split(" · ")
  box.className = "city-popup transport-popup curb-popup"
  const location = `${street} · ${side}`
  box.querySelector(".station-foot")?.remove()
  let row = box.querySelector<HTMLElement>(".curb-rule:last-child")
  if (box.dataset.curb !== location || !row) {
    box.dataset.curb = location
    box.append(
      curbHeading(
        streetName(street ?? "Parking sign"),
        side?.replace(/ side$/, "") ?? "Side unknown",
        false,
      ),
    )
    row = node("div", "", "curb-rule")
    poleSigns.set(row, [])
    box.append(row)
  }
  const signs = poleSigns.get(row)!
  const raw = description ?? label
  if (raw !== "PAY-BY-CELL LOCATOR NUMBER")
    signs.push({
      category: category!,
      description: raw,
      summary: signSummary(raw),
      arrow: raw.match(/<->|-->|<--/)?.[0],
    })
  const original = row.querySelector("details") ?? node("details", "")
  if (!original.childElementCount) original.append(node("summary", "Original sign wording"))
  original.append(node("p", raw), node("small", [code, source].filter(Boolean).join(" · ")))
  row.replaceChildren(parkingStatus((now) => poleStatus(signs, now)))
  const meters = signs.filter((s) => s.summary?.limit)
  const directions = new Set(signs.map((s) => s.arrow))
  const arrowText = (arrow: string) =>
    arrow === "<->" ? "↔ both ways" : arrow === "-->" ? "→ right" : "← left"
  for (const sign of [...meters, ...signs.filter((s) => !s.summary?.limit)]) {
    const { summary, arrow } = sign
    if (summary?.limit) {
      row.append(
        curbFact("Meter", summary.hours.replace("Monday-Saturday", "Mon–Sat")),
        curbFact("Max stay", summary.limit),
        curbFact("Cost", "Check the meter"),
      )
    } else if (summary) {
      if (summary.hours !== "Anytime" || signs.length > 1)
        row.append(
          node(
            "div",
            summary.title + (sign.category === "Street cleaning" ? " · Street cleaning" : ""),
            "curb-restriction",
          ),
          node("div", summary.hours, "curb-hours"),
        )
    } else {
      row.append(
        node("div", sign.description.replace(/\s+\(SUPERSEDES [^)]+\)$/i, ""), "curb-restriction"),
      )
    }
    if (arrow && directions.size > 1) row.append(node("small", arrowText(arrow)))
  }
  const common = signs[0]?.arrow
  if (common && directions.size === 1) row.append(node("small", `Sign arrow: ${arrowText(common)}`))
  if (!signs.length) row.append(node("div", "Check the meter for hours, limits and rates."))
  row.append(original)
  box.append(curbFooter(false))
}

/** Show total parking cost for complete hourly tiers; keep conditional rates verbatim. */
export function parkingPrices(rates: string | null) {
  if (!rates || rates === "N/A") return "Unknown"
  const tiers = rates.split(" / ")
  const totals: string[] = []
  let cents = 0
  for (const [index, tier] of tiers.entries()) {
    const match = /^\$(\d+)\.(\d\d) (1st|2nd|3rd) Hour$/.exec(tier)
    if (!match || match[3] !== ["1st", "2nd", "3rd"][index]) return rates
    cents += Number(match[1]) * 100 + Number(match[2])
    totals.push(`${index + 1} hr${index ? "s" : ""} $${(cents / 100).toFixed(2)}`)
  }
  return totals.join("\n")
}

/** Passenger car eligibility under the meter schedule alone. */
export function meterParkingStatus(curb: MeterCurb, now: Date) {
  const active = curb.rules.map((rule) => parkingHoursActive(rule.hours, now))
  if (active.includes(undefined) || active.filter(Boolean).length > 1)
    return "Check meter hours on site"
  const rule = curb.rules[active.indexOf(true)]
  if (!rule) return "Outside meter hours · Check signs"
  if (rule.vehicle === "All vehicles") return "Paid parking now · All vehicles"
  return rule.vehicle === "Charter Bus Only"
    ? "Charter buses only now"
    : "Commercial vehicles only now"
}

/** Metered curb details describe posted pricing only, never availability or legality. */
export function meterCurbPopup(curb: MeterCurb) {
  const box = node("div", "", "city-popup transport-popup curb-popup meter-curb")
  box.append(curbHeading(curb.street, curb.side, true))
  const block = node("div", `ParkNYC ${curb.zone}`, "curb-block")
  if (curb.from && curb.to) block.append(node("div", `${curb.from} to ${curb.to}`))
  box.append(parkingStatus((now) => meterParkingStatus(curb, now)))
  for (const rule of curb.rules) {
    const row = node("div", "", "curb-rule")
    if (curb.rules.length > 1 || rule.vehicle !== "All vehicles")
      row.append(node("b", rule.vehicle))
    const hours = rule.hours
      ?.replace(/Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday/g, (d) => d.slice(0, 3))
      .replaceAll("-", "–")
    row.append(
      curbFact("When", hours && hours !== "N/A" ? hours : "Unknown"),
      curbFact(
        "Max stay",
        rule.limit && rule.limit !== "N/A" ? rule.limit.replace("Hour", "hour") : "Unknown",
      ),
      curbFact("Cost", parkingPrices(rule.rates)),
    )
    box.append(row)
  }
  box.append(block, curbFooter(true))
  return box
}
