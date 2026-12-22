import * as L from "leaflet"

/** Scale around the pointer immediately, merging wheel bursts into one short transition. */
export function setupMapZoom(map: L.Map) {
  const container = map.getContainer()
  const reduced = matchMedia("(prefers-reduced-motion: reduce)")
  let frame = 0
  let target = map.getZoom()
  let anchor = L.latLng(0, 0)
  let offset = L.point(0, 0)
  let start = 0
  let initial = target
  let updating = false
  function cancel() {
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    map.fire("smoothzoomend")
  }
  function step() {
    frame = 0
    const progress = reduced.matches ? 1 : Math.min(1, (performance.now() - start + 12) / 105)
    const zoom = target + (initial - target) * (1 - progress) ** 2
    updating = true
    // Avoid compounding Leaflet's integer pixel rounding on every frame.
    const center = map.unproject(map.project(anchor, zoom).subtract(offset), zoom)
    map.setView(center, zoom, { animate: false })
    updating = false
    if (progress < 1) frame = requestAnimationFrame(step)
    else map.fire("smoothzoomend")
  }
  function zoomBy(delta: number, point: L.Point) {
    initial = map.getZoom()
    const reversing = delta * (target - initial) < 0
    target = Math.max(
      map.getMinZoom(),
      Math.min(map.getMaxZoom(), (frame && !reversing ? target : initial) + delta),
    )
    const continuing = frame && !reversing
    offset = point.subtract(map.getSize().divideBy(2))
    anchor = map.unproject(map.project(map.getCenter()).add(offset))
    start = performance.now()
    if (continuing) return
    if (frame) cancel()
    if (initial !== target) {
      map.fire("smoothzoomstart")
      step()
    }
  }
  container.addEventListener(
    "wheel",
    (event) => {
      if (
        event.target instanceof Element &&
        event.target.closest(".leaflet-control,.leaflet-popup")
      )
        return
      const delta = L.DomEvent.getWheelDelta(event)
      if (!delta) return
      event.preventDefault()
      zoomBy(Math.max(-1, Math.min(1, delta / 100)), map.mouseEventToContainerPoint(event))
    },
    { passive: false },
  )
  container.addEventListener(
    "click",
    (event) => {
      if (!(event.target instanceof Element)) return
      const button = event.target.closest(".leaflet-control-zoom a")
      if (!button) return
      event.preventDefault()
      event.stopPropagation()
      const direction = button.classList.contains("leaflet-control-zoom-in") ? 1 : -1
      zoomBy(direction * (event.shiftKey ? 3 : 1), map.getSize().divideBy(2))
    },
    true,
  )
  map.on("movestart", () => {
    if (frame && !updating) cancel()
  })
}
