for (const code of document.querySelectorAll<HTMLElement>("pre code")) {
  const copy = document.createElement("button")
  const label = code.id === "endpoint" ? "Copy URL" : `Copy ${code.id} example`
  copy.textContent = label
  copy.setAttribute("aria-live", "polite")
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(code.textContent ?? "")
      copy.textContent = "Copied"
    } catch {
      const range = document.createRange()
      range.selectNodeContents(code)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      copy.textContent = "Text selected. Copy manually."
    }
    window.setTimeout(() => (copy.textContent = label), 2500)
  }
  code.after(copy)
}
