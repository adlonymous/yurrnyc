import { mobilityFile } from "./mobility"

type Timetable = [service: string, destination: string, seconds: number[]][]
type Calendar = Record<string, string[]>
const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
})

/** Compare GTFS service-day times (including 24:xx) against New York wall time. */
export function nextDepartures(calendar: Calendar, rows: Timetable, now: Date) {
  const parts = Object.fromEntries(clock.formatToParts(now).map((p) => [p.type, Number(p.value)]))
  const today = Date.UTC(parts.year!, parts.month! - 1, parts.day!)
  const current = parts.hour! * 3600 + parts.minute! * 60 + parts.second!
  const result: { seconds: number; destination: string }[] = []
  for (const offset of [-1, 0, 1]) {
    const date = new Date(today + offset * 86400000).toISOString().slice(0, 10)
    const active = new Set(calendar[date])
    for (const [service, destination, times] of rows) {
      if (!active.has(service)) continue
      for (const time of times) {
        const seconds = time + offset * 86400
        if (seconds >= current && seconds < current + 86400) result.push({ seconds, destination })
      }
    }
  }
  return result.sort((a, b) => a.seconds - b.seconds)
}

function departureTime(seconds: number) {
  const time = document.createElement("time")
  const hour = Math.floor(seconds / 3600) % 24
  time.textContent = `${hour % 12 || 12}:${String(Math.floor(seconds / 60) % 60).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`
  return time
}

/** Give uppercase MTA bus labels mixed case while retaining abbreviations and route codes. */
export function busDisplayName(name: string) {
  return name.replace(/\b[A-Z]{2,}\b/g, (word) => {
    if (
      /^(JFK|LGA|NY|NYC|NJ|MTA|LIRR|SBS|FDR|UN|BMCC|SI|LIC|LTD|EXP|NW|NE|SE|SW|PATH|QCC|SUNY|CUNY|NYU|BQE|MSG|USA|US|VA|YMCA)$/.test(
        word,
      )
    )
      return word
    if (word === "BKLYN") return "Brooklyn"
    return word[0] + word.slice(1).toLowerCase()
  })
}

function renderStationTimes(panel: HTMLElement, times: ReturnType<typeof nextDepartures>) {
  const groups = new Map<string, number[]>()
  for (const { destination, seconds } of times) {
    const group = groups.get(destination) ?? []
    if (group.length < 3) group.push(seconds)
    groups.set(destination, group)
  }
  const rows = document.createDocumentFragment()
  const badges = panel.parentElement!.querySelectorAll(".station-routes span")
  for (const [destination, seconds] of groups) {
    const row = document.createElement("div")
    row.className = "station-direction"
    const label = document.createElement("div")
    const [route, ...parts] = destination.split(" · ")
    const directions = panel.closest(".bus-popup") ? parts.map(busDisplayName) : parts
    label.textContent =
      badges.length === 1 && badges[0]!.textContent === route && parts.length
        ? directions.join(" · ")
        : [route, ...directions].join(" · ")
    const schedule = document.createElement("div")
    for (const value of seconds) {
      const time = departureTime(value)
      if (value >= 86400) {
        const day = document.createElement("small")
        day.textContent = "Tomorrow"
        time.append(day)
      }
      schedule.append(time)
    }
    row.append(label, schedule)
    rows.append(row)
  }
  panel.replaceChildren(rows)
}

/** Load just the selected stop's timetable shard when a popup opens. */
export async function showDepartures(popup: HTMLElement) {
  const panel = popup.querySelector<HTMLElement>(".departures")
  if (!panel) return
  if (!panel.childElementCount) panel.textContent = "Loading scheduled departures…"
  try {
    const ids = popup.dataset.stops!.split(",")
    const [calendar, groups] = await Promise.all([
      mobilityFile<Calendar>("calendar.bin"),
      Promise.all(
        ids.map(async (id) => {
          const shard = Number(id.split(":")[1]) % 256
          const file = await mobilityFile<Record<string, Timetable>>(`times-${shard}.bin`)
          const rows = file[id] ?? []
          if (ids.length === 1) return rows
          return rows.map(([service, route, times]): Timetable[number] => [
            service,
            `${route} · ${id.startsWith("bus:") ? "Stop" : "Station"} ${id.split(":")[1]}`,
            times,
          ])
        }),
      ),
    ])
    const times = nextDepartures(calendar, groups.flat(), new Date())
    if (!times.length) {
      panel.textContent = "No scheduled times available for the next 24 hours."
      return
    }
    if (popup.classList.contains("station-popup")) return renderStationTimes(panel, times)
    const title = document.createElement("strong")
    title.textContent = "Scheduled departures · ET"
    panel.replaceChildren(title)
    for (const { seconds, destination } of times.slice(0, 6)) {
      const row = document.createElement("div")
      const time = departureTime(seconds)
      row.append(time, (seconds >= 86400 ? "Tomorrow · " : "") + destination)
      panel.append(row)
    }
  } catch {
    panel.textContent = "Scheduled departures unavailable."
  }
}
