import type { Map } from "maplibre-gl"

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
      state(true, "Use 2D for building records")
      map.setMaxPitch(50)
      map.jumpTo({ pitch: 50 })
    } catch (error) {
      failed(error)
    }
  }
  state(false)
  if (pending) city.click()
}
