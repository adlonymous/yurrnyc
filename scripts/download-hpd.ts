import { hpdSlices } from "./hpd-sources.ts"
import { downloadSocrataSlices } from "./download-socrata.ts"

if (!process.env.NYC_HPD_DIR) throw new Error("Set NYC_HPD_DIR to a new private directory")
const option = process.argv[2] ?? "--years=1"
if (!/^--years=[1345]$/.test(option) || process.argv.length > 3)
  throw new Error("HPD download expects --years=1, --years=3, --years=4 or --years=5")
const years = Number(option.slice(8))
await downloadSocrataSlices(process.env.NYC_HPD_DIR, hpdSlices(years, years > 1))
