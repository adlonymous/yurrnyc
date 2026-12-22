import { createLocalWorker } from "./local-worker.ts"
import { initializeInspections, importCityInspections } from "./inspection-import.ts"

const runtime = createLocalWorker(Number(process.env.PORT ?? 8787))
await initializeInspections(runtime)
if (process.env.NYC_CITY_DIR)
  console.log(
    "Published inspections",
    await importCityInspections(runtime, process.env.NYC_CITY_DIR),
  )

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, async () => {
    await runtime.dispose()
  })
}
console.log(`YurrNYC listening on ${await runtime.ready}`)
