import type { setupCityLayers } from "./city-layers"
import type { InvestigationMap, MapEvidence } from "./investigation-map"
import { developmentLenses, developmentLots, type DevelopmentLot } from "./development-data"

const el = (id: string) => document.getElementById(id)!
function node(tag: string, value: string) {
  const n = document.createElement(tag)
  n.textContent = value
  return n
}
const format = (n: number | null) => (n == null ? "Unknown" : n.toLocaleString("en-US"))
const metrics: [string, (l: DevelopmentLot) => string][] = [
  ["Homes", (l) => format(l.homes)],
  ["Lot (sq ft)", (l) => format(l.area)],
  ["Homes / acre", (l) => format(l.density)],
  ["Built (approx.)", (l) => l.year?.toString() ?? "Unknown"],
  ["Buildings", (l) => format(l.buildings)],
  ["Floors", (l) => format(l.floors)],
  ["Built FAR", (l) => format(l.far)],
  ["Land use", (l) => developmentLenses.land.labels[(l.land ?? 0) - 1] ?? "Unknown"],
  ["Districts & overlays", (l) => l.zones.join(" · ") || "Unknown"],
  ["Map sheet", (l) => l.sheet ?? "Unknown"],
]
function source(lot: DevelopmentLot) {
  const a = document.createElement("a")
  a.href = `https://zola.planning.nyc.gov/lot/${lot.id[0]}/${Number(lot.id.slice(1, 6))}/${Number(lot.id.slice(6))}`
  a.target = "_blank"
  a.rel = "noreferrer"
  a.textContent = `ZoLa · ${lot.id}`
  return a
}
/** Both workspaces keep the same renderer, camera and address investigation. */
export function setupDevelopment(map: InvestigationMap, city: ReturnType<typeof setupCityLayers>) {
  const active = () => location.pathname === "/development"
  const panel = el("analysis-panel"),
    tools = el("development-tools"),
    toggle = el("toggle-analysis")
  const lens = el("development-lens") as HTMLSelectElement
  const pick = el("analysis-lot") as HTMLSelectElement
  const slider = el("scenario-far") as HTMLInputElement
  const results = el("analysis-results")
  const group = map.group("city:development")
  let visible = new Map<string, DevelopmentLot>()
  let selected: DevelopmentLot | undefined,
    pinned: DevelopmentLot | undefined,
    origin: string | undefined
  let controller: AbortController | undefined, timer: number | undefined
  let explore = new URLSearchParams({ market: "neighborhood" })
  const current = () => developmentLenses[lens.value as keyof typeof developmentLenses]
  const zoom = el("zoom-lots")
  const status = el("development-status")
  const chart = el("analysis-chart")
  const years = el("analysis-years")
  const links = el("lot-links")
  function scenario() {
    if (!selected?.area) return
    el("scenario-result").textContent =
      `${Number(slider.value).toFixed(2)} × ${format(selected.area)} sq ft = ${format(Math.round(selected.area * Number(slider.value)))} sq ft of floor area`
  }
  slider.oninput = scenario
  function analyze() {
    if (panel.hidden) return
    const lot = selected
    el("analysis-scenario").hidden = !lot?.area
    results.replaceChildren()
    links.replaceChildren()
    chart.replaceChildren()
    years.hidden = true
    if (!lot) {
      if (!zoom.hidden) {
        const closer = document.createElement("button")
        closer.textContent = "Zoom in to inspect lots"
        closer.onclick = () => zoom.click()
        results.append(closer)
      } else results.textContent = "Choose a lot to inspect its records."
      return
    }
    const sites = pinned && pinned.id !== lot.id ? [pinned, lot] : [lot]
    const table = document.createElement("table")
    const header = table.insertRow()
    header.append(node("th", sites.length === 2 ? "Tax lots" : "Tax lot"))
    for (const l of sites) header.append(node("th", l.address))
    for (const [name, value] of metrics) {
      const row = table.insertRow()
      row.append(node("th", name))
      for (const l of sites) row.append(node("td", value(l)))
    }
    const pin = document.createElement("button")
    pin.textContent = pinned ? "Clear comparison" : "Pin to compare"
    pin.onclick = () => {
      pinned = pinned ? undefined : lot
      analyze()
      paint()
      panel.scrollTop = 0
      pick.focus({ preventScroll: true })
    }
    results.append(table, pin)
    if (pinned && sites.length === 1)
      results.append(node("p", "Choose another lot to compare with this one."))
    for (const l of sites) links.append(source(l))
    results.append(
      node(
        "p",
        "Built FAR describes existing floor area. Permitted floor area requires a zoning review.",
      ),
    )
    const dated = [...visible.values()].filter((l) => l.year)
    if (dated.length) {
      years.hidden = false
      const scale = developmentLenses.age
      scale.labels.forEach((label, i) => {
        const count = dated.filter((l) => scale.bin(l) === i).length
        const row = node("div", "")
        row.className = "era-bar"
        const track = node("span", ""),
          bar = node("i", "")
        bar.style.width = `${(count / dated.length) * 100}%`
        bar.style.backgroundColor = scale.colors[i]!
        track.append(bar)
        row.append(label, track, format(count))
        chart.append(row)
      })
      chart.append(
        node(
          "p",
          `${dated.length} of ${visible.size} lots intersecting the map bounds have a recorded year. This chart groups today’s lots by year built. It excludes demolished buildings.`,
        ),
      )
    }
    scenario()
  }
  function choices(message = "Choose a tax lot") {
    if (panel.hidden) return
    const rows = [...visible.values()].sort((a, b) => a.address.localeCompare(b.address))
    if (selected && !visible.has(selected.id)) rows.unshift(selected)
    pick.replaceChildren(
      new Option(message, ""),
      ...rows.map((l) => new Option(`${l.address} · ${l.id}`, l.id)),
    )
    pick.value = selected?.id ?? ""
    analyze()
  }
  function expand(open: boolean) {
    if (panel.hidden === !open) return
    const view = map.view()
    map.closeLotPopup()
    panel.hidden = !open
    document.body.classList.toggle("analyzing", open)
    toggle.setAttribute("aria-expanded", String(open))
    if (open) {
      choices()
      el("close-analysis").focus({ preventScroll: true })
    }
    map.move(view)
    refresh()
  }
  toggle.onclick = () => expand(Boolean(panel.hidden))
  el("close-analysis").onclick = () => {
    expand(false)
    toggle.focus()
  }
  panel.onkeydown = (e) => {
    if (e.key === "Escape") el("close-analysis").click()
  }
  function select(lot: DevelopmentLot) {
    selected = lot
    origin = undefined
    pick.value = lot.id
    analyze()
    panel.scrollTop = 0
  }
  pick.onchange = () => {
    const lot = visible.get(pick.value)
    if (lot) {
      select(lot)
      map.move({ ...lot.at, zoom: map.view().zoom })
      paint()
    } else {
      selected = undefined
      analyze()
      paint()
    }
  }
  function popup(lot: DevelopmentLot) {
    select(lot)
    requestAnimationFrame(() => {
      if (!panel.hidden) map.closeLotPopup()
      paint()
    })
    const box = node("div", "")
    box.className = "lot-popup"
    const button = document.createElement("button")
    button.textContent = "Analyze lot"
    button.onclick = () => expand(true)
    box.append(
      node("b", lot.address),
      node("div", `${format(lot.homes)} homes · Built ${lot.year ?? "unknown"}`),
      node("div", `${lot.zones.join(" · ") || "Zoning unknown"} · Built FAR ${format(lot.far)}`),
      source(lot),
      button,
    )
    return box
  }
  let painted = false
  function paint() {
    if (painted && (!active() || !group.syncLots)) group.clear()
    painted = false
    if (!active()) return
    painted = visible.size > 0
    const scale = current()
    const batch = new Map<string, MapEvidence>()
    for (const l of visible.values()) {
      const color =
        l.id === selected?.id
          ? "#ffcb00"
          : l.id === pinned?.id
            ? "#171717"
            : (scale.colors[scale.bin(l)] ?? "#aaaeb3")
      const point: MapEvidence = {
        parcel: l.id === selected?.id ? "selected" : l.id === pinned?.id ? "pinned" : "ordinary",
        at: l.at,
        lots: l.lots,
        color,
        radius: 0,
        weight: 1,
        popup: () => popup(l),
      }
      if (group.syncLots) batch.set(l.id, point)
      else group.add(point)
    }
    group.syncLots?.(batch)
  }
  function key() {
    const scale = current()
    el("development-key").replaceChildren(
      ...[...scale.labels, "Unknown"].map((label, i) => {
        const swatch = node("span", label)
        swatch.style.setProperty("--swatch", scale.colors[i] ?? "#aaaeb3")
        return swatch
      }),
    )
  }
  async function load(signal: AbortSignal) {
    let frame = 0
    try {
      const { lots, manifest, failed } = await developmentLots(map.view(), signal, (partial) => {
        if (frame || !active() || !partial.size) return
        frame = requestAnimationFrame(() => {
          frame = 0
          if (signal.aborted) return
          visible = partial
          paint()
        })
      })
      signal.throwIfAborted()
      visible = lots
      if (origin && lots.has(origin)) selected = lots.get(origin)
      const date = new Date(manifest.zoningRevision * 1000).toISOString().slice(0, 10)
      el("development-source").textContent =
        `NYC Planning · PLUTO ${manifest.pluto} · Zoning updated ${date}. NYC Finance tax lots.`
      el("development-source").title = manifest.snapshot
      status.textContent = failed
        ? "Some lots unavailable. Move the map to retry."
        : lots.size
          ? `PLUTO ${manifest.pluto} · Zoning ${date}`
          : "No mapped lots here"
      choices(lots.size ? "Choose a tax lot" : "No lots in view")
      paint()
    } catch {
      if (signal.aborted) return
      status.textContent = "Lots unavailable. Move the map to retry."
      visible.clear()
      paint()
      choices(status.textContent)
    } finally {
      cancelAnimationFrame(frame)
    }
  }
  function refresh() {
    controller?.abort()
    if (timer) cancelAnimationFrame(timer)
    if (!active()) {
      paint()
      if (panel.hidden) return
    }
    if (document.body.classList.contains("welcoming")) return
    zoom.hidden = map.worldPixels() >= 256 * 2 ** 16
    if (!zoom.hidden) {
      visible.clear()
      paint()
      choices("Zoom in to see lots")
      status.textContent = ""
      return
    }
    status.textContent = "Loading tax lots…"
    const request = new AbortController()
    controller = request
    timer = requestAnimationFrame(() => void load(request.signal))
  }
  zoom.onclick = () => map.move({ ...map.view(), zoom: 17 })
  function route() {
    const dev = active()
    if (location.pathname === "/") expand(false)
    if (!dev) map.closeLotPopup()
    document.body.classList.toggle("developing", dev)
    document.title = dev ? "YurrNYC · Development" : "YurrNYC · Explore New York"
    el("workspace-explore").setAttribute("aria-pressed", String(!dev))
    el("workspace-development").setAttribute("aria-pressed", String(dev))
    tools.hidden = !dev
    const value = new URLSearchParams(location.search).get("lens")
    if (value && Object.hasOwn(developmentLenses, value)) lens.value = value
    key()
    refresh()
  }
  lens.onchange = () => {
    const url = new URL(location.href)
    url.searchParams.set("lens", lens.value)
    history.replaceState(null, "", url)
    key()
    paint()
  }
  function switchWorkspace(dev: boolean) {
    if (active() === dev) return
    if (dev)
      explore = new URLSearchParams({
        overlays: [...city.selected].join(","),
        ...city.marketParams(),
      })
    const params = dev ? new URLSearchParams() : explore
    const url = new URL(location.href)
    url.pathname = dev ? "/development" : "/map"
    if (dev) url.searchParams.set("lens", lens.value)
    else url.searchParams.delete("lens")
    history.pushState(null, "", url)
    city.restore(params.get("overlays"), params.get("market"), params)
    route()
  }
  el("workspace-development").onclick = () => switchWorkspace(true)
  el("workspace-explore").onclick = () => switchWorkspace(false)
  map.onMove(refresh)
  return {
    route,
    refresh,
    active,
    close: () => expand(false),
    address(bbl?: string) {
      origin = bbl
      selected = undefined
      refresh()
    },
  }
}
