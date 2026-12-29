import { getQuickJS, type QuickJSDeferredPromise } from "quickjs-emscripten"
import { createCitySdk, searchCitySdk } from "./city-sdk.ts"

// This disposable process owns all WASM handles, including those left by an interrupted guest.
async function run(code: string, discovery: boolean) {
  const sdk = discovery ? undefined : createCitySdk()
  const vm = (await getQuickJS()).newContext()
  vm.runtime.setMemoryLimit(32 * 1024 * 1024)
  vm.runtime.setMaxStackSize(512 * 1024)
  let interrupts = 0,
    reads = 0
  vm.runtime.setInterruptHandler(() => ++interrupts > 3000)
  const pending: { promise: QuickJSDeferredPromise; name: string; args: string }[] = []
  const api = vm.newObject()
  for (const name of sdk?.names ?? []) {
    vm.newFunction(name, (input) => {
      if (++reads > 16) throw new Error("Exceeded 16 NYC reads")
      if (!input || vm.typeof(input) !== "string")
        throw new Error("Expected serialized NYC arguments")
      const args = vm.getString(input)
      if (args.length > 16384) throw new Error("NYC arguments too large")
      const promise = vm.newPromise()
      pending.push({ promise, name, args })
      return promise.handle
    }).consume((fn) => vm.setProp(api, name, fn))
  }
  if (sdk) vm.setProp(vm.global, "bridge", api)
  else
    vm.newString(JSON.stringify(searchCitySdk("", true))).consume((value) =>
      vm.setProp(vm.global, "catalogJSON", value),
    )
  const argument = discovery ? "catalog" : "nyc"
  const invoke = /^\s*async\s*(?:\([^)]*\)|[a-zA-Z_$][\w$]*)\s*=>/.test(code)
    ? `(${code.trim().replace(/;$/, "")}\n)(${argument})`
    : `(async () => {\n${code}\n})()`
  const program = `(async () => {
    "use strict";
    ${
      discovery
        ? "const catalog = JSON.parse(catalogJSON);"
        : `const nyc = Object.fromEntries(Object.keys(bridge).map(name => [name,
      async args => JSON.parse(await bridge[name](JSON.stringify(args))) ]));`
    }
    return JSON.stringify(await ${invoke});
  })()`
  const task = vm.unwrapResult(vm.evalCode(program, "investigation.js", { type: "global" }))
  for (let round = 0; round < 100; round++) {
    vm.unwrapResult(vm.runtime.executePendingJobs(256))
    for (const { promise, name, args } of pending.splice(0)) {
      if (!sdk) throw new Error("Discovery cannot read NYC records")
      const result = JSON.stringify(await sdk.read(name, JSON.parse(args)))
      if (result.length > 500000) throw new Error("NYC read too large; narrow your query")
      vm.newString(result).consume((value) => promise.resolve(value))
    }
    const state = vm.getPromiseState(task)
    if (state.type === "pending") {
      if (!vm.runtime.hasPendingJob()) throw new Error("NYC program left an unresolved promise")
      continue
    }
    const value = vm.unwrapResult(state)
    if (vm.typeof(value) !== "string") throw new Error("Return a JSON value from the program")
    const json = vm.getString(value)
    if (Buffer.byteLength(json) > 64000) throw new Error("Result exceeds 64 KB; return a summary")
    return { result: JSON.parse(json), sources: sdk?.sources ?? [] }
  }
  throw new Error("NYC program exceeded the async job budget")
}

process.once("message", async ({ code, discovery }: { code: string; discovery: boolean }) => {
  try {
    const data = await run(code, discovery)
    if (Buffer.byteLength(JSON.stringify(data)) > 128000)
      throw new Error("Response with sources exceeds 128 KB; reduce reads")
    process.send!(data)
  } catch (error) {
    process.send!({ error: String(error).slice(0, 6000) })
  }
})
