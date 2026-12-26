import type { Map } from "maplibre-gl"

/** Limit the 3D preview to the high-detail interior of the local Flatbush tile pack. */
export function setupFlatbushView(map: Map, credit: HTMLElement, refreshLayers: () => void) {
  const id = "flatbush-3d"
  const flat = document.getElementById("flat-view")!
  const city = document.getElementById("city-view")!
  const status = document.getElementById("dimension-status")!
  const pending =
    !!status.textContent || new URLSearchParams(location.search).get("flatbush") === "3d"
  const attribution = document.createElement("span")
  let revision = 0
  function inFlatbush() {
    const { lng, lat } = map.getCenter()
    return Math.abs(lng + 73.96) < 0.019 && Math.abs(lat - 40.648) < 0.014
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
    if (city.getAttribute("aria-pressed") === "true") return
    if (!inFlatbush()) {
      const template = document.getElementById("flatbush-link") as HTMLTemplateElement
      status.replaceChildren("3D is available in Flatbush. ", template.content.cloneNode(true))
      return
    }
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
    // Zooming around a cursor can move the center beyond the preview while it is still visible.
    if (
      city.getAttribute("aria-pressed") === "true" &&
      !map.getBounds().intersects([
        [-73.979, 40.634],
        [-73.941, 40.662],
      ])
    )
      restore()
    if (inFlatbush() && status.querySelector("a")) status.replaceChildren()
  }
  state(false)
  update()
  map.on("moveend", update)
  if (pending) city.click()
}
