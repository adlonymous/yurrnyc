import { createLocalWorker } from "./local-worker.ts"
import { importVectorMap } from "./import-vector-map.ts"
import { importNeighborhood } from "./neighborhood-import.ts"
import { importProperties } from "./property-import.ts"
import { importServiceRequests } from "./service-request-import.ts"
import { importHpdHistory } from "./hpd-import.ts"
import { importNycAddresses } from "./address-import.ts"
import { initializeInspections, importCityInspections } from "./inspection-import.ts"

const runtime = createLocalWorker(Number(process.env.PORT ?? 8787))
if (process.env.NYC_VECTOR_DIR) console.log("Published vector map", await importVectorMap(runtime))
await initializeInspections(runtime)
if (process.env.NYC_PROPERTY_DIR)
  console.log("Published properties", await importProperties(runtime, process.env.NYC_PROPERTY_DIR))
for (const directory of [process.env.NYC_PLACES_DIR, process.env.NYC_STREETS_DIR]) {
  if (directory)
    console.log("Published neighborhood layers", await importNeighborhood(runtime, directory))
}
if (process.env.NYC_311_DIR)
  console.log(
    "Published service requests",
    await importServiceRequests(runtime, process.env.NYC_311_DIR),
  )
if (process.env.NYC_HPD_DIR)
  console.log("Published HPD history", await importHpdHistory(runtime, process.env.NYC_HPD_DIR))
if (process.env.NYC_ADDRESS_DIR)
  console.log("Published addresses", await importNycAddresses(runtime, process.env.NYC_ADDRESS_DIR))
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
