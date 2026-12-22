import { hpdSlices } from "./hpd-sources.ts"
import { downloadSocrataSlices } from "./download-socrata.ts"

if (!process.env.NYC_HPD_DIR) throw new Error("Set NYC_HPD_DIR to a new private directory")
await downloadSocrataSlices(process.env.NYC_HPD_DIR, hpdSlices())
