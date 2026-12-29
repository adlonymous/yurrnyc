import app from "../apps/api/dist/worker.js"
import { handleStagingRequest } from "./staging-gate.ts"

export default {
  fetch(request, env, ctx) {
    return handleStagingRequest(request, env, (clean) => app.fetch(clean, env, ctx))
  },
}
