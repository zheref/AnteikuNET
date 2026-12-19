// launchd's entry point for the intranet server: `node serve.mts --root <dir> --port 80`.
import { runServe } from "./server.mts"

await runServe(process.argv.slice(2), { proc: process })
