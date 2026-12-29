import { timingSafeEqual } from "node:crypto"
import { createServer } from "node:http"
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import { createCityMcpServer } from "./city-mcp.ts"

/** Private Streamable HTTP origin. A reverse proxy must rewrite Host to the loopback address. */
export function createCityHttpServer(token: string | undefined) {
  if (!token || !/^[A-Za-z0-9_-]{43,128}$/.test(token))
    throw new Error("YURRNYC_MCP_TOKEN must be a random 43–128 character base64url token")
  const credential = Buffer.from(`Bearer ${token}`)
  return createServer({ requestTimeout: 10000, headersTimeout: 5000 }, async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store")
    const reject = (status: number) => {
      res.writeHead(status, { Connection: "close" })
      res.end()
    }
    if (req.url !== "/mcp") return reject(404)
    if (
      req.headers.origin !== undefined ||
      req.headers.host !== `127.0.0.1:${req.socket.localPort}`
    )
      return reject(403)
    const provided = Buffer.from(req.headers.authorization ?? "")
    if (provided.length !== credential.length || !timingSafeEqual(provided, credential)) {
      res.setHeader("WWW-Authenticate", 'Bearer realm="yurrnyc-city"')
      return reject(401)
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST")
      return reject(405)
    }
    if (req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/json")
      return reject(415)
    let body: unknown
    try {
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length
        if (size > 128000) return reject(413)
        chunks.push(chunk)
      }
      body = JSON.parse(Buffer.concat(chunks).toString())
    } catch {
      return reject(400)
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) return reject(400)
    const connection = new AbortController()
    const server = createCityMcpServer(connection.signal)
    const transport = new StreamableHTTPServerTransport({
      enableJsonResponse: true,
    })
    res.once("close", () => {
      connection.abort()
      void server.close()
    })
    try {
      await server.connect(transport)
      await transport.handleRequest(req, res, body)
    } catch {
      if (!res.headersSent) reject(500)
      else res.destroy()
    }
  })
}

if (import.meta.main) {
  const port = Number(process.env.YURRNYC_MCP_PORT ?? 8790)
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid YURRNYC_MCP_PORT")
  createCityHttpServer(process.env.YURRNYC_MCP_TOKEN).listen(port, "127.0.0.1", () => {
    console.error(`City MCP listening on http://127.0.0.1:${port}/mcp`)
  })
}
