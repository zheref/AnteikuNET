import { env } from "node:process"
import type { GatsbyNode } from "gatsby"
import { createPreview } from "./ops/preview/kazoku"

// Only Gatsby's local development server registers this route. The installed
// Studio server has its own handlers and never imports development fixtures.
export const onCreateDevServer: GatsbyNode["onCreateDevServer"] = ({ app }) => {
  if (env.NODE_ENV === "development") app.use("/api/kazoku", createPreview())
}
