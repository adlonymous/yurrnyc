import { fork } from "node:child_process"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { searchCitySdk } from "./city-sdk.ts"
import { createCityTools, cityReply as reply } from "./city-tools.ts"

let active = 0

/** Each stateless HTTP request owns its MCP connection; sandbox capacity is shared. */
export function createCityMcpServer(connection?: AbortSignal) {
  return createCityTools(searchCitySdk, runCityProgram, connection)
}

async function runCityProgram(code: string, signal: AbortSignal, discovery: boolean) {
  if (active >= 3) return reply({ error: "All NYC sandboxes busy; retry shortly" })
  signal.throwIfAborted()
  const child = fork(new URL("./city-sandbox.ts", import.meta.url), [], {
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    execArgv: ["--max-old-space-size=128"],
    env: { YURRNYC_PORT: process.env.YURRNYC_PORT, YURRNYC_INDEX: process.env.YURRNYC_INDEX },
  })
  active++
  try {
    return await new Promise<ReturnType<typeof reply>>((resolve) => {
      const cancel = () =>
        resolve(reply({ error: "NYC execution cancelled or exceeded 20 seconds" }))
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(20000)])
      deadline.addEventListener("abort", cancel, { once: true })
      child.once("message", (data: Record<string, unknown>) => resolve(reply(data)))
      child.once("error", () => resolve(reply({ error: "NYC sandbox could not start" })))
      child.once("exit", () => {
        deadline.removeEventListener("abort", cancel)
        resolve(reply({ error: "NYC sandbox stopped before returning a result" }))
      })
      child.send({ code, discovery })
    })
  } finally {
    child.kill("SIGKILL")
    active--
  }
}
if (import.meta.main) await createCityMcpServer().connect(new StdioServerTransport())
