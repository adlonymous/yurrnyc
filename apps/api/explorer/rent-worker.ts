import { blendBoundaryRents } from "../src/streeteasy-rent"

// Run historical rent smoothing off the gesture/render thread. A superseded frame is terminated.
self.onmessage = ({
  data,
}: {
  data: { ids: Uint8Array; width: number; prices: number[]; adjacent: number[][] }
}) => {
  const field = blendBoundaryRents(
    data.ids,
    data.width,
    data.prices,
    data.adjacent.map((ids) => new Set(ids)),
  )
  const colors = Uint8Array.from(field, (v) =>
    v ? 1 + Math.round(254 * Math.min(1, Math.max(0, (v - 1500) / 6000))) : 0,
  )
  self.postMessage(colors, { transfer: [colors.buffer] })
}
