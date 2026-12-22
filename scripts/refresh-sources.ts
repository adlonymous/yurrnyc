import { execFileSync } from "node:child_process"
import { mkdirSync, writeFileSync } from "node:fs"
import { isAbsolute, join, resolve, relative } from "node:path"

/** Acquire an isolated set of source extracts. Only the staging preparer can promote it. */
export function refreshSources(root: string) {
  if (!root || !isAbsolute(root) || !relative(process.cwd(), resolve(root)).startsWith("../"))
    throw new Error("Choose a new private source directory outside the repository")
  process.umask(0o077)
  mkdirSync(root, { mode: 0o700 })
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NYC_ADDRESS_DIR: join(root, "addresses"),
    NYC_311_DIR: join(root, "311"),
    NYC_HPD_DIR: join(root, "hpd"),
    NYC_CITY_DIR: join(root, "inspections"),
    NYC_PLACES_DIR: join(root, "places"),
  }
  const run = (script: string, ...args: string[]) =>
    execFileSync(process.execPath, [`scripts/${script}.ts`, ...args], { env, stdio: "inherit" })
  const startedAt = new Date().toISOString()
  run("download-addresses")
  run("download-311")
  run("download-hpd", "--years=3")
  run("download-inspections")
  run("download-properties", join(root, "properties"))
  run("download-places")
  run("street-activity-sources", join(root, "street-inputs"))
  run("download-street-activity", join(root, "street-inputs"), join(root, "streets"))
  writeFileSync(
    join(root, "complete.json"),
    JSON.stringify({ startedAt, completedAt: new Date().toISOString() }),
    { flag: "wx" },
  )
}
if (import.meta.main) refreshSources(process.argv[2] ?? "")
