import { createLocalWorker } from "./local-worker.ts"

const runtime = createLocalWorker(Number(process.env.PORT ?? 8787))

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, async () => {
    await runtime.dispose()
  })
}
console.log(`YurrNYC listening on ${await runtime.ready}`)
