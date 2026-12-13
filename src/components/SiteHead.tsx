import * as React from "react"
import { schemeKey, themeColor } from "../theme/scheme"
import { cssVariables } from "../theme/cssVariables"

const TOKENS = cssVariables()
// Apply a saved choice before the first paint, even before Gatsby hydrates the header.
const restoreScheme = `try {
  const saved = localStorage.getItem("${schemeKey}")
  if (saved === "light" || saved === "dark") document.documentElement.dataset.scheme = saved
} catch {}`

/** Shared document head: title, colour-scheme hints and the token sheet. */
const SiteHead: React.FC<{ title: string; description?: string }> = ({ title, description }) => (
  <>
    <title>{title}</title>
    {description ? <meta name="description" content={description} /> : null}
    <meta name="color-scheme" content="light dark" />
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="icon" type="image/png" sizes="32x32" href="/favicon.png" />
    <link rel="apple-touch-icon" type="image/png" sizes="180x180" href="/apple-touch-icon-180x180.png" />
    <meta name="application-name" content="AnteikuNET" />
    <meta name="apple-mobile-web-app-title" content="AnteikuNET" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    <meta name="theme-color" media="(pointer: coarse)" content="#22130c" />
    <meta name="theme-color" media="(prefers-color-scheme: light)" content={themeColor("light")} />
    <meta name="theme-color" media="(prefers-color-scheme: dark)" content={themeColor("dark")} />
    <script id="anteikunet-scheme" dangerouslySetInnerHTML={{ __html: restoreScheme }} />
    <style id="anteikunet-tokens">{TOKENS}</style>
  </>
)

export default SiteHead
