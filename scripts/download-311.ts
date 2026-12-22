import { serviceRequestSlices } from "./service-request-sources.ts"
import { downloadSocrataSlices } from "./download-socrata.ts"

if (!process.env.NYC_311_DIR) throw new Error("Set NYC_311_DIR to a new private directory")
await downloadSocrataSlices(process.env.NYC_311_DIR, serviceRequestSlices())
