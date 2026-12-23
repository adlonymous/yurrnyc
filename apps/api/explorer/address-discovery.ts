import { normalizeListingAddress } from "../src/nyc-address"
type Candidate = {
  address: string
  bin: string
  zip?: string
  addressPointId: string
  addressVersion: string
  approximate?: boolean
}
type Results = { candidates: Candidate[]; addressVersion: string }
const key = "yurrnyc.recent"
function recent() {
  try {
    const rows: Candidate[] = JSON.parse(localStorage.getItem(key) ?? "[]")
    return rows
      .filter(
        (r) =>
          typeof r.address === "string" &&
          /^\d+$/.test(r.addressPointId) &&
          /^[a-f0-9]{64}$/.test(r.addressVersion),
      )
      .slice(0, 5)
  } catch {
    return []
  }
}
/** Keep only canonical building addresses locally, excluding the original listing and apartment. */
export function rememberAddress(row: Candidate) {
  try {
    localStorage.setItem(
      key,
      JSON.stringify(
        [row, ...recent().filter((r) => r.addressPointId !== row.addressPointId)].slice(0, 5),
      ),
    )
  } catch {
    /* Private browsing may disable storage. */
  }
}
/** Use the same pinned address point selection for autocomplete and building clicks. */
export function setupDiscovery(field: HTMLInputElement, choose: (row: Candidate) => void) {
  const list = document.getElementById("suggestions")!
  const status = document.getElementById("address-status")!
  let pending: AbortController | undefined
  let revision = 0,
    index = -1
  function close() {
    revision++
    pending?.abort()
    status.textContent = ""
    list.hidden = true
    field.setAttribute("aria-expanded", "false")
    field.removeAttribute("aria-activedescendant")
    index = -1
  }
  function show(rows: Candidate[], history = false) {
    close()
    if (!rows.length) {
      if (!history)
        status.textContent = "No matches. Check the spelling or try just the street name."
      return
    }
    list.replaceChildren()
    for (const [i, row] of rows.entries()) {
      const entry = document.createElement("button")
      entry.type = "button"
      entry.id = `suggestion-${i}`
      entry.setAttribute("role", "option")
      entry.tabIndex = -1
      const detail = document.createElement("span")
      detail.textContent = [
        row.zip,
        row.approximate ? "Building alias" : "",
        rows.some((other) => other !== row && other.address === row.address)
          ? `BIN ${row.bin} · Point ${row.addressPointId}`
          : "",
      ]
        .filter(Boolean)
        .join(" · ")
      entry.append(`${history ? "Recent · " : ""}${row.address}`)
      if (detail.textContent) entry.append(detail)
      entry.onmousedown = (e) => e.preventDefault()
      entry.onclick = () => {
        close()
        field.blur()
        choose(row)
      }
      list.append(entry)
    }
    list.hidden = false
    list.scrollTop = 0
    field.setAttribute("aria-expanded", "true")
  }
  field.onfocus = () => show(recent(), true)
  field.onblur = close
  field.oninput = () => {
    close()
    const q = normalizeListingAddress(field.value),
      current = revision
    if (!q) return show(recent(), true)
    if (q.length < 2) return
    setTimeout(async () => {
      if (current !== revision) return
      pending = new AbortController()
      const loading = setTimeout(() => {
        if (current === revision) status.textContent = "Searching addresses…"
      }, 300)
      try {
        const response = await fetch(`/v1/addresses?${new URLSearchParams({ q })}`, {
          signal: AbortSignal.any([pending.signal, AbortSignal.timeout(8000)]),
        })
        if (current !== revision) return
        if (response.status === 429) {
          status.textContent = "Too many searches. Wait a minute and try again."
          return
        }
        if (!response.ok) throw new Error("Address suggestions unavailable")
        const data: Results = await response.json()
        if (current === revision)
          show(data.candidates.map((row) => ({ ...row, addressVersion: data.addressVersion })))
      } catch {
        if (current === revision)
          status.textContent =
            "Suggestions unavailable. Enter the full address and borough to search."
      } finally {
        clearTimeout(loading)
      }
    }, 180)
  }
  field.onkeydown = (e) => {
    if (e.key === "Escape") return close()
    if (list.hidden) return
    const rows = list.querySelectorAll("button")
    if (e.key === "Enter" && index >= 0) {
      e.preventDefault()
      rows[index]!.click()
      return
    }
    if (!["ArrowUp", "ArrowDown"].includes(e.key)) return
    e.preventDefault()
    index =
      e.key === "ArrowDown" ? (index + 1) % rows.length : index <= 0 ? rows.length - 1 : index - 1
    rows.forEach((row, i) => row.setAttribute("aria-selected", String(i === index)))
    field.setAttribute("aria-activedescendant", rows[index]!.id)
    rows[index]!.scrollIntoView({ block: "nearest" })
  }
  field.form!.addEventListener("submit", close)
  return async (bin: string, version: string | undefined, container: HTMLElement) => {
    container.textContent = "Looking up building…"
    try {
      const response = await fetch(
        `/v1/addresses?${new URLSearchParams({ bin, ...(version ? { version } : {}) })}`,
      )
      if (!response.ok) throw new Error()
      const data: Results = await response.json()
      container.textContent = data.candidates.length
        ? "Investigate this building"
        : "No registered address point for this footprint."
      for (const row of data.candidates) {
        const entry = document.createElement("button")
        entry.textContent = `${row.address} · ${row.approximate ? "Building alias" : `Point ${row.addressPointId}`} →`
        entry.onclick = () => choose({ ...row, addressVersion: data.addressVersion })
        container.append(entry)
      }
    } catch {
      container.textContent = "Building lookup unavailable. Try a street address."
    }
  }
}
