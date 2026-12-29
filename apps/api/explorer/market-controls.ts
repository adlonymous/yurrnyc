import { marketMetrics, streetMetric } from "../src/streeteasy-history"
import { rentBedrooms } from "../src/streeteasy-rent"

/** The map legend and layer picker share one measure, cut and URL state. */
export function setupMarketControls(
  market: HTMLSelectElement,
  bedrooms: HTMLSelectElement,
  month: HTMLInputElement,
) {
  const panel = document.createElement("div")
  panel.className = "market-controls"
  const modes = document.createElement("div")
  modes.className = "market-modes"
  modes.setAttribute("role", "radiogroup")
  modes.setAttribute("aria-label", "Market layer")
  const zip = market.querySelector("optgroup")
  const groups = {
    rent: document.createElement("optgroup"),
    sale: document.createElement("optgroup"),
    zip,
  }
  groups.rent.label = "StreetEasy · Rentals"
  groups.sale.label = "StreetEasy · Sales"
  for (const key of Object.keys(rentBedrooms))
    groups.rent.append(new Option(marketMetrics.medianAskingRent[0], key))
  for (const [key, [label, category]] of Object.entries(marketMetrics))
    if (key !== "medianAskingRent") groups[category].append(new Option(label, key))
  market.insertBefore(groups.rent, zip)
  market.insertBefore(groups.sale, zip)
  market.options[0]!.hidden = true

  const radios = new Map<string, HTMLInputElement>()
  for (const [key, label] of Object.entries({
    rent: "Rentals",
    sale: "Sales",
    ...(zip && { zip: "By ZIP" }),
    off: "Off",
  })) {
    const item = document.createElement("label")
    const radio = document.createElement("input")
    radio.type = "radio"
    radio.name = "market-mode"
    radio.value = key
    radio.onchange = () => {
      market.value =
        key === "rent"
          ? "neighborhood"
          : key === "sale"
            ? "medianAskingPrice"
            : key === "zip"
              ? "rent"
              : ""
      market.dispatchEvent(new Event("change"))
      panel.scrollIntoView({ block: "nearest" })
    }
    radios.set(key, radio)
    item.append(radio, label)
    modes.append(item)
  }

  const source = document.createElement("div")
  source.className = "market-source"
  const cut = document.createElement("select")
  cut.onchange = () => {
    bedrooms.value = cut.value
    bedrooms.dispatchEvent(new Event("change"))
  }
  const date = document.createElement("input")
  date.type = "month"
  date.onchange = () => {
    month.value = date.value
    month.dispatchEvent(new Event("change"))
  }
  function field(label: string, control: HTMLSelectElement | HTMLInputElement) {
    const row = document.createElement("label")
    const caption = document.createElement("span")
    caption.textContent = label
    row.append(caption, control)
    return row
  }
  const measure = field("Measure", market)
  const filter = field("Size", cut)
  const period = field("Month", date)
  panel.append(modes, source, measure, filter, period)

  function sync() {
    const metric = streetMetric(market.value)
    const mode = metric ? marketMetrics[metric][1] : market.value ? "zip" : "off"
    radios.get(mode)!.checked = true
    for (const [name, group] of Object.entries(groups)) if (group) group.hidden = name !== mode
    measure.hidden = mode === "off"
    filter.hidden = period.hidden = !metric
    source.textContent = metric
      ? "StreetEasy · Neighborhoods"
      : market.value
        ? "Zillow · ZIP codes"
        : "Market shading is off"
    if (!metric) return
    date.min = month.min
    date.max = month.max
    date.value = month.value
    const sale = mode === "sale"
    filter.firstElementChild!.textContent = sale ? "Home type" : "Bedrooms"
    if (cut.dataset.mode !== mode) {
      cut.dataset.mode = mode
      cut.replaceChildren(...Array.from(bedrooms.options, (o) => new Option(o.text, o.value)))
    }
    cut.value = bedrooms.value
    // Old map links encode asking rent and apartment size in a single value.
    for (const option of groups.rent.querySelectorAll("option"))
      if (Object.hasOwn(rentBedrooms, option.value)) option.hidden = option.value !== bedrooms.value
  }
  return { panel, sync }
}
