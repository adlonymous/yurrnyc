import { RpcTarget } from "cloudflare:workers"
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { createInvestigationServer } from "./investigation-mcp.ts"
import { createCityTools, cityReply } from "./city-tools.ts"
import { basinSqlReader, queryCityBasin } from "./city-basin.ts"
import catalog from "city:catalog"

const encoder = new TextEncoder()
function search(query) {
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter(Boolean)
  const matches = (text) => !terms.length || terms.some((term) => text.toLowerCase().includes(term))
  const methods = catalog.methods.filter((m) => matches(`${m.name} ${m.description}`))
  return {
    ...catalog,
    tables: catalog.tables.filter((t) => matches([t.name, t.notes, ...t.fields].join(" "))),
    methods:
      terms.length && methods.length <= 2
        ? methods
        : methods.map(({ name, description, example }) => ({ name, description, example })),
  }
}

// The only capability passed across the isolate boundary is read(name, serializedArgs).
class CityReads extends RpcTarget {
  #read
  constructor(read) {
    super()
    this.#read = read
  }
  read(name, args) {
    return this.#read(name, args)
  }
}

async function run(env, code, signal, discovery) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(20000)])
  const sources = []
  let reads = 0,
    pending = 0,
    failure,
    closed = false
  const client = new Client({ name: "city-worker", version: "1" })
  const [local, remote] = InMemoryTransport.createLinkedPair()
  const api = createInvestigationServer((url, init) => {
    const path = new URL(url).pathname
    if (!["/v1/properties", "/v1/investigations", "/v1/neighborhood"].includes(path))
      throw new Error("Unknown endpoint")
    return env.API.fetch(`https://internal${path}`, {
      ...init,
      redirect: "manual",
      signal: deadline,
      headers: { "Content-Type": "application/json", "X-Yurr-Staging-Key": env.SERVICE_KEY },
    })
  })
  const bridge = new CityReads(async (name, args) => {
    pending++
    try {
      deadline.throwIfAborted()
      if (closed || failure || ++reads > 16) throw new Error("NYC read budget exhausted")
      if (typeof args !== "string" || args.length > 16384) throw new Error("Invalid NYC arguments")
      const input = JSON.parse(args)
      let data
      if (name === "query") {
        data = await queryCityBasin(
          catalog.namespace,
          catalog.tables,
          input,
          basinSqlReader(env.ACCOUNT, env.BASIN_TOKEN, deadline),
        )
        const { rows: _rows, ...trace } = data
        sources.push(trace)
      } else {
        if (!catalog.methods.some((m) => m.name === name)) throw new Error("Unknown NYC method")
        const result = await client.callTool({ name, arguments: input })
        data = result.structuredContent
        if (result.isError || !data)
          throw new Error(JSON.stringify(data ?? result.content).slice(0, 2500))
        const {
          queryId,
          query,
          datasets,
          manifest,
          snapshot,
          warnings,
          lotIssue,
          registrationIssue,
          nextArguments,
        } = data
        sources.push({
          name,
          queryId,
          query,
          datasets,
          manifest,
          snapshot,
          warnings,
          lotIssue,
          registrationIssue,
          hasMore: !!nextArguments,
        })
      }
      const text = JSON.stringify(data)
      if (encoder.encode(text).length > 500000)
        throw new Error("NYC read too large; narrow your query")
      return text
    } catch (e) {
      failure = String(e).slice(0, 3000)
      throw new Error(failure)
    } finally {
      pending--
    }
  })
  try {
    if (!discovery) {
      await api.connect(remote)
      await client.connect(local)
    }
    const argument = discovery ? "catalog" : "nyc"
    const call = /^async\s*(?:\([^)]*\)|[a-zA-Z_$][\w$]*)\s*=>/.test(code)
      ? `(${code.replace(/;$/, "")}\n)(${argument})`
      : `(async()=>{\n${code}\n})()`
    const guest = env.LOADER.load({
      compatibilityDate: "2026-12-01",
      compatibilityFlags: [],
      globalOutbound: null,
      limits: { cpuMs: 100, subRequests: 20 },
      mainModule: "guest.js",
      modules: {
        "guest.js": `
        import {WorkerEntrypoint} from "cloudflare:workers"
        for(const key of ["process","Cloudflare","require","Buffer"]) {
          if(key in globalThis) Object.defineProperty(globalThis,key,{value:undefined,configurable:false,writable:false})
        }
        export default class extends WorkerEntrypoint {
          async run(input){
            ${discovery ? "const catalog=JSON.parse(input)" : `const nyc=Object.fromEntries(${JSON.stringify(["query", ...catalog.methods.map((m) => m.name)])}.map(name=>[name,async args=>JSON.parse(await input.read(name,JSON.stringify(args)))]))`}
            return JSON.stringify(await ${call})
          }
        }`,
      },
    })
    const output = await Promise.race([
      guest.getEntrypoint().run(discovery ? JSON.stringify(catalog) : bridge),
      new Promise((_, reject) =>
        deadline.addEventListener("abort", () => reject(new Error("NYC deadline exceeded")), {
          once: true,
        }),
      ),
    ])
    if (failure || pending) throw new Error(failure ?? "Await all NYC reads")
    if (typeof output !== "string" || encoder.encode(output).length > 64000)
      throw new Error("Return a JSON value within 64 KB")
    const data = { result: JSON.parse(output), sources }
    if (encoder.encode(JSON.stringify(data)).length > 128000)
      throw new Error("Response with sources exceeds 128 KB")
    return cityReply(data)
  } catch (e) {
    return cityReply({ error: failure ?? String(e).slice(0, 3000) })
  } finally {
    closed = true
    await client.close()
    await api.close()
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (url.pathname !== "/mcp" || url.search) return new Response(null, { status: 404 })
    if (request.headers.has("Origin")) return new Response(null, { status: 403 })
    const credential = encoder.encode(request.headers.get("Authorization") ?? "")
    const expected = encoder.encode(`Bearer ${env.MCP_TOKEN}`)
    if (
      !env.MCP_TOKEN ||
      credential.length !== expected.length ||
      !crypto.subtle.timingSafeEqual(credential, expected)
    )
      return new Response(null, { status: 401, headers: { "WWW-Authenticate": "Bearer" } })
    if (request.method !== "POST")
      return new Response(null, { status: 405, headers: { Allow: "POST" } })
    if (
      !/^\d+$/.test(request.headers.get("content-length") ?? "") ||
      Number(request.headers.get("content-length")) > 128000
    )
      return new Response(null, { status: 413 })
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true })
    const server = createCityTools(search, (...args) => run(env, ...args), request.signal)
    try {
      await server.connect(transport)
      const response = await transport.handleRequest(request)
      const result = new Response(response.body, response)
      result.headers.set("Cache-Control", "private, no-store")
      return result
    } finally {
      await server.close()
    }
  },
}
