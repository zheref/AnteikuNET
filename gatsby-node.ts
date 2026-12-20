import { env } from "node:process"
import type { ServerResponse } from "node:http"
import type { GatsbyNode } from "gatsby"
import { createPreview } from "./ops/preview/kazoku"
import { studioKazoku } from "./src/lib/kazokuPreview"

// Navigate the browser to the trusted Studio origin. Never proxy the board,
// owner credentials or cookies through Gatsby. Only GET routes are redirected.
export const onCreateDevServer: GatsbyNode["onCreateDevServer"] = ({ app }) => {
  if (env.NODE_ENV !== "development") return
  if (env.GATSBY_KAZOKU_DEMO === "1") {
    app.use("/api/kazoku", createPreview())
    return
  }
  app.get(/^\/kazoku\/?$/, (_req: unknown, res: ServerResponse) => {
    res.writeHead(302, { Location: studioKazoku, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" })
    res.end()
  })
}
