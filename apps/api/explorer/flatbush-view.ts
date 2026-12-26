import type { Map } from "maplibre-gl"

/** Limit the 3D preview to the high-detail interior of the local Flatbush tile pack. */
export function setupFlatbushView(map: Map, credit: HTMLElement, refreshLayers: () => void) {
  const id = "flatbush-3d"
  const control = document.createElement("div")
  control.className = "maplibregl-ctrl maplibregl-ctrl-group map-dimension"
  control.setAttribute("role", "group")
  control.setAttribute("aria-label", "Map view")
  const flat = document.createElement("button")
  const city = document.createElement("button")
  flat.textContent = "2D"
  city.textContent = "3D"
  flat.title = "Show the flat map"
  city.title = "Show Flatbush in 3D"
  const status = document.createElement("span")
  status.setAttribute("role", "status")
  control.append(flat, city, status)
  map.addControl({ onAdd: () => control, onRemove: () => control.remove() }, "top-right")
  const attribution = document.createElement("span")
  let revision = 0
  function available() {
    const { lng, lat } = map.getCenter()
    const minZoom = map.getContainer().clientWidth < 600 ? 14.8 : 15.5
    return (
      map.getZoom() >= minZoom && Math.abs(lng + 73.96) < 0.019 && Math.abs(lat - 40.648) < 0.014
    )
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
    state(false, message)
    map.setMaxPitch(0)
  }
  flat.onclick = () => restore()
  city.onclick = async () => {
    if (!available() || city.getAttribute("aria-pressed") === "true") return
    const request = ++revision
    state(true, "Loading 3D…")
    function failed(error: unknown) {
      if (request !== revision) return
      console.warn("Flatbush 3D unavailable", error)
      restore("3D unavailable. Try again.")
    }
    try {
      const { TiltshiftLayer } = await import("@tiltshift-maps/sdk")
      if (request !== revision) return
      const layer = new TiltshiftLayer({
        id,
        tiles: "/nyc/flatbush/",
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
      state(true, "Use 2D for building records")
      map.setMaxPitch(50)
      map.jumpTo({ pitch: 50 })
    } catch (error) {
      failed(error)
    }
  }
  function update() {
    control.hidden = !available()
    if (control.hidden && city.getAttribute("aria-pressed") === "true") restore()
  }
  state(false)
  update()
  map.on("moveend", update)
}
