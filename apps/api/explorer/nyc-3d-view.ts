import type { Map } from "maplibre-gl"
import type { TiltshiftLayer } from "@tiltshift-maps/sdk"
import { warmTiltshiftOverview } from "./tiltshift-overview"

/** Keep the same illustrated city layer active across boroughs, searches and zoom levels. */
export function setupNyc3dView(map: Map, credit: HTMLElement, refreshLayers: () => void) {
  const id = "nyc-3d"
  const flat = document.getElementById("flat-view")!
  const city = document.getElementById("city-view")!
  const status = document.getElementById("dimension-status")!
  const params = new URLSearchParams(location.search)
  const pending =
    !!status.textContent || params.get("mode") === "3d" || params.get("flatbush") === "3d"
  const attribution = document.createElement("span")
  let revision = 0
  let active: TiltshiftLayer | undefined
  let lastZoom = map.getZoom()
  function warmWideView() {
    const zoom = map.getZoom()
    if (zoom < lastZoom || zoom <= 14) warmTiltshiftOverview()
    lastZoom = zoom
  }
  function preloadGround() {
    const connection = (
      navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }
    ).connection
    if (!connection?.saveData && !connection?.effectiveType?.includes("2g")) warmTiltshiftOverview()
  }
  function rememberMode(active: boolean) {
    const url = new URL(location.href)
    url.searchParams.delete("flatbush")
    if (active) url.searchParams.set("mode", "3d")
    else url.searchParams.delete("mode")
    history.replaceState(null, "", url)
  }
  function state(active: boolean, message = "") {
    flat.setAttribute("aria-pressed", String(!active))
    city.setAttribute("aria-pressed", String(active))
    status.textContent = message
  }
  function restore(message = "") {
    revision++
    active = undefined
    map.off("zoom", warmWideView)
    map.off("idle", preloadGround)
    if (map.getLayer(id)) {
      map.removeLayer(id)
      refreshLayers()
    }
    attribution.remove()
    rememberMode(false)
    state(false, message)
    map.setMaxPitch(0)
  }
  flat.onclick = () => restore()
  city.onclick = async () => {
    if (city.getAttribute("aria-pressed") === "true") return
    const request = ++revision
    lastZoom = map.getZoom()
    warmWideView()
    map.on("zoom", warmWideView)
    state(true, "Loading 3D…")
    function failed(error: unknown) {
      if (request !== revision) return
      console.warn("NYC 3D unavailable", error)
      restore("3D unavailable. Try again.")
    }
    try {
      const { TiltshiftLayer } = await import("@tiltshift-maps/sdk")
      if (request !== revision) return
      const layer = new TiltshiftLayer({
        id,
        tiles: "/nyc/tiltshift/",
        workerURL: "/vector/worker.js",
        labels: false,
        onError: (error) => queueMicrotask(() => failed(error)),
      })
      map.addLayer(layer, map.getLayer("city-heatmap") ? "city-heatmap" : "hpd-footprints")
      refreshLayers()
      await layer.ready
      if (request !== revision) return
      attribution.innerHTML = ` · <a href="/tiltshift-NOTICE.md.txt" target="_blank" rel="noreferrer">Tiltshift</a> · ${layer.dataAttribution}`
      credit.append(attribution)
      rememberMode(true)
      active = layer
      refreshLayers()
      state(true)
      map.setMaxPitch(50)
      map.jumpTo({ pitch: 50 })
      // Give visible street-level assets priority before preparing the next zoom-out.
      map.once("idle", preloadGround)
    } catch (error) {
      failed(error)
    }
  }
  state(false)
  if (pending) city.click()
  return () => active
}
