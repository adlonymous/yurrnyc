/** A saved investigation includes its original URL fragment and only the available counts. */
export type ShortlistData = {
  hash: string
  address: string
  bin: string
  radius: number
  period: string
  housing?: {
    complaints: number
    violations: number
    openViolations: number
    reportedProblems?: Record<string, number>
  }
  services?: Record<string, number>
  inspections?: number
}

type SavedView = ShortlistData & { notes: string; checked: string[] }
const storageKey = "yurrnyc.shortlist.v1"

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
}

function isCounts(value: unknown) {
  return (
    value === undefined ||
    (value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.values(value).every(isCount))
  )
}

function isSavedView(value: unknown): value is SavedView {
  if (!value || typeof value !== "object") return false
  const view = value as Partial<SavedView>
  const h = view.housing
  return (
    typeof view.hash === "string" &&
    /^#\S+$/.test(view.hash) &&
    typeof view.address === "string" &&
    typeof view.bin === "string" &&
    typeof view.period === "string" &&
    !!view.period.trim() &&
    isCount(view.radius) &&
    view.radius > 0 &&
    typeof view.notes === "string" &&
    Array.isArray(view.checked) &&
    view.checked.every((key) => typeof key === "string") &&
    (h === undefined ||
      (h != null &&
        isCount(h.complaints) &&
        isCount(h.violations) &&
        isCount(h.openViolations) &&
        isCounts(h.reportedProblems))) &&
    isCounts(view.services) &&
    (view.inspections === undefined || isCount(view.inspections))
  )
}

type Metric = [label: string, count: (view: ShortlistData) => number | undefined, question?: string]
const building: Metric[] = [
  ["Complaints", (v) => v.housing?.complaints],
  ["Violations", (v) => v.housing?.violations],
  [
    "Open violations",
    (v) => v.housing?.openViolations,
    "Which repairs are pending, and when will they be finished?",
  ],
  [
    "Heat reports",
    (v) => v.housing?.reportedProblems?.heat,
    "How is heat controlled in this unit? Ask about winter repairs.",
  ],
  [
    "Hot water reports",
    (v) => v.housing?.reportedProblems?.hotWater,
    "Run the shower and check how long the water takes to warm up.",
  ],
  [
    "Mold reports",
    (v) => v.housing?.reportedProblems?.mold,
    "Check ceilings and window frames for moisture. Ask about past leaks.",
  ],
  [
    "Pest reports",
    (v) => v.housing?.reportedProblems?.pests,
    "Check around pipes for gaps. How often does management arrange pest control?",
  ],
]
const nearby: Metric[] = [
  [
    "Noise",
    (v) => v.services?.noise,
    "Listen from the bedroom with windows open and closed. Visit again in the evening.",
  ],
  [
    "Illegal parking",
    (v) => v.services?.illegal_parking,
    "Check curb access near the entrance at your usual arrival time.",
  ],
  [
    "Sanitation",
    (v) => v.services?.sanitation,
    "Where does the building store trash between collections?",
  ],
  [
    "Street & sidewalk",
    (v) => v.services?.street_conditions,
    "Walk your route to transit and check the crossings and pavement.",
  ],
  [
    "Rodent inspections",
    (v) => v.inspections,
    "Ask how outdoor bins are secured and where to report pest sightings.",
  ],
]

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = "") {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = text
  return node
}

function button(text: string, action: () => void) {
  const node = element("button", text)
  node.type = "button"
  node.onclick = action
  return node
}

function checkbox(text: string, checked: boolean, change: (checked: boolean) => void) {
  const label = element("label")
  const input = element("input")
  input.type = "checkbox"
  input.checked = checked
  input.onchange = () => change(input.checked)
  label.append(input, text)
  return label
}

function scope(view: ShortlistData) {
  return `${view.period} · ${view.radius} m`
}

function viewingPlan(view: SavedView, persist: () => void) {
  const plan = element("details")
  plan.append(element("summary", "Viewing checklist & notes"))
  function task(key: string, text: string) {
    plan.append(
      checkbox(text, view.checked.includes(key), (checked) => {
        view.checked = view.checked.filter((item) => item !== key)
        if (checked) view.checked.push(key)
        persist()
      }),
    )
  }
  for (const [title, metrics] of [
    ["Building", building],
    ["Nearby", nearby],
  ] as const) {
    for (const [label, count, question] of metrics) {
      const n = count(view)
      if (question && n) task(label, `${title} · ${label}: ${n}. ${question}`)
    }
  }
  if (view.housing?.complaints || view.housing?.violations)
    task(
      "repairs",
      "Building history: Ask which reported problems affected this unit and what was fixed.",
    )
  task("contact", "Who handles urgent repairs after hours? Get their contact details.")
  const notes = element("textarea")
  notes.value = view.notes
  notes.rows = 4
  notes.autocomplete = "off"
  notes.spellcheck = false
  notes.oninput = () => {
    view.notes = notes.value
    persist()
  }
  const label = element("label", "Private notes")
  label.append(notes)
  plan.append(label)
  return plan
}

function comparison(views: SavedView[]) {
  const region = element("div", "", "shortlist-table")
  region.tabIndex = 0
  region.setAttribute("role", "region")
  region.setAttribute("aria-label", "Address comparison")
  const table = element("table")
  table.createCaption().textContent = scope(views[0]!)
  const header = table.createTHead().insertRow()
  for (const name of ["Address", ...views.map((v) => `${v.address} · BIN ${v.bin}`)]) {
    const cell = element("th", name)
    cell.scope = "col"
    header.append(cell)
  }
  for (const [title, metrics] of [
    ["Building history · HPD", building],
    ["Neighborhood · 311 and inspections", nearby],
  ] as const) {
    const group = table.createTBody()
    const heading = element("th", title)
    heading.colSpan = views.length + 1
    heading.scope = "rowgroup"
    group.insertRow().append(heading)
    for (const [label, count] of metrics) {
      const row = group.insertRow()
      const name = element("th", label)
      name.scope = "row"
      row.append(name)
      for (const view of views)
        row.insertCell().textContent = count(view)?.toLocaleString("en-US") ?? "Unavailable"
    }
  }
  region.append(table)
  return region
}

/** Keep the shortlist on this browser. Only the pinned fragment goes to the explorer on restore. */
export function setupShortlist(target: HTMLElement, restore: (hash: string) => void) {
  let current: ShortlistData | null = null
  let views: SavedView[] = []
  let stored: string | null = null
  const selected = new Set<SavedView>()
  const dialog = element("dialog", "", "shortlist-dialog")
  dialog.setAttribute("aria-labelledby", "shortlist-heading")
  const header = element("div", "", "record-header")
  const heading = element("h2", "Shortlist")
  heading.id = "shortlist-heading"
  const close = button("Close", () => dialog.close())
  heading.append(close)
  const warning = element("div")
  warning.setAttribute("role", "alert")
  header.append(heading, warning)
  const body = element("div", "", "shortlist-body")
  dialog.append(header, body)
  document.body.append(dialog)

  const save = button("Save address", () => {
    if (!current) return
    let view = views.find((v) => v.hash === current?.hash)
    if (!view) {
      view = { ...current, notes: "", checked: [] }
      views.unshift(view)
      persist()
    }
    showList(view)
    dialog.showModal()
  })
  const open = button("Shortlist", () => {
    showList()
    dialog.showModal()
  })
  target.classList.add("shortlist-actions")
  target.append(save, open)

  function update(data: ShortlistData | null) {
    current = data
    save.hidden = !data
    save.textContent = views.some((v) => v.hash === data?.hash)
      ? "Checklist & notes"
      : "Save address"
    open.textContent = `Shortlist (${views.length})`
  }

  function persist() {
    update(current)
    try {
      if (localStorage.getItem(storageKey) !== stored) {
        warning.textContent =
          "Shortlist changed in another tab. Copy your edits and reload before saving."
        return
      }
      const next = JSON.stringify(views)
      localStorage.setItem(storageKey, next)
      stored = next
      warning.textContent = ""
    } catch {
      warning.textContent =
        "Changes are temporary. Enable browser storage or free up space before leaving."
    }
  }

  function showList(expanded?: SavedView) {
    body.replaceChildren(
      element("p", "Saved only in this browser. Anyone using this profile can read your notes."),
    )
    if (!views.length) {
      body.append(element("p", "Choose Save address after a search to start a viewing checklist."))
      return
    }
    const status = element("p")
    status.setAttribute("role", "status")
    const compare = button("Compare", () => {
      const back = button("Back to shortlist", () => {
        showList()
        body.querySelector("button")?.focus()
      })
      body.replaceChildren(
        back,
        comparison([...selected]),
        element(
          "p",
          "Counts reflect the saved records. Multiple reports can describe one incident. Inspections alone don’t confirm rodents.",
        ),
      )
      dialog.scrollTop = 0
      back.focus()
    })
    function validateSelection() {
      const [first, ...rest] = selected
      let message = ""
      if (selected.size > 4) message = "Select at most 4 addresses."
      else if (first && rest.some((v) => v.period !== first.period || v.radius !== first.radius))
        message = `Reopen each different view, set ${scope(first)} and save again to compare.`
      else if (new Set([...selected].map((v) => v.bin)).size !== selected.size)
        message = "Select only one view per building."
      else if (selected.size < 2) message = "Select 2–4 buildings with matching dates and radii."
      compare.disabled = !!message
      compare.textContent = `Compare (${selected.size})`
      status.textContent = message || `Ready to compare · ${scope(first!)}`
    }
    validateSelection()
    const controls = element("div", "", "shortlist-row")
    controls.append(status, compare)
    body.append(controls)
    for (const view of expanded ? [expanded, ...views.filter((v) => v !== expanded)] : views) {
      const row = element("section")
      row.setAttribute("aria-label", `${view.address} · ${scope(view)}`)
      const select = checkbox(view.address, selected.has(view), (checked) => {
        if (checked) selected.add(view)
        else selected.delete(view)
        validateSelection()
      })
      const actions = element("div", "", "shortlist-row")
      actions.append(
        button("Reopen", () => {
          dialog.close()
          restore(view.hash)
        }),
        button("Remove", () => {
          if (
            !window.confirm(
              `Remove ${view.address} (${scope(view)}) and delete its notes and checklist?`,
            )
          )
            return
          views = views.filter((v) => v !== view)
          selected.delete(view)
          persist()
          showList()
          close.focus()
        }),
      )
      const plan = viewingPlan(view, persist)
      plan.open = view === expanded
      row.append(select, element("p", `BIN ${view.bin} · ${scope(view)}`), actions, plan)
      body.append(row)
    }
    dialog.scrollTop = 0
  }

  try {
    stored = localStorage.getItem(storageKey)
    const parsed: unknown = JSON.parse(stored ?? "[]")
    if (Array.isArray(parsed)) views = parsed.filter(isSavedView)
  } catch {
    warning.textContent = "Couldn’t read the shortlist. Check browser storage before saving."
  }
  update(null)
  return { update, open: () => open.click() }
}
