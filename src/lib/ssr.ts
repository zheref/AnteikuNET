import type { GatsbySSR } from "gatsby"

/**
 * The document language, set on <html> for every page at build time. It lives
 * under src/ so the coverage set (jest.config.cjs collectCoverageFrom) measures
 * it; gatsby-ssr.tsx only re-exports it.
 */
export const onRenderBody: GatsbySSR["onRenderBody"] = ({ setHtmlAttributes }) => {
  setHtmlAttributes({ lang: "en" })
}
