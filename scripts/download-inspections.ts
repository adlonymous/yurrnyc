import { downloadSocrataSlices } from "./download-socrata.ts"
import { inspectionSlices } from "./inspection-import.ts"

if (!process.env.NYC_CITY_DIR) throw new Error("Set NYC_CITY_DIR to a new private directory")
await downloadSocrataSlices(process.env.NYC_CITY_DIR, inspectionSlices())
