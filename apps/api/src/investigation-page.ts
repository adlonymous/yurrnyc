/** Bind every page to the same normalized query, source versions and semantics. */
export async function investigationPage(query: object, cursor?: string) {
  const semanticVersion = 1
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify({ query, semanticVersion })),
  )
  const queryId = Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, "0")).join("")
  const offset = cursor === undefined ? 0 : Number(cursor.split(":")[1])
  if (
    cursor !== undefined &&
    (!Number.isSafeInteger(offset) ||
      offset <= 0 ||
      offset % 250 ||
      cursor !== `${queryId}:${offset}`)
  )
    return null
  return { queryId, semanticVersion, offset }
}
