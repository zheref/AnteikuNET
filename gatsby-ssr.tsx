import type { GatsbySSR } from "gatsby"

/** The document language, set on <html> for every page at build time. */
export const onRenderBody: GatsbySSR["onRenderBody"] = ({ setHtmlAttributes }) => {
  setHtmlAttributes({ lang: "en" })
}
