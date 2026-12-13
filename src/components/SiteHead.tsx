import * as React from "react"
import { hex } from "../theme/color"
import { cssVariables } from "../theme/cssVariables"
import { dark, light } from "../theme/tokens"

const TOKENS = cssVariables()

/** Shared document head: title, colour-scheme hints and the token sheet. */
const SiteHead: React.FC<{ title: string; description?: string }> = ({ title, description }) => (
  <>
    <title>{title}</title>
    {description ? <meta name="description" content={description} /> : null}
    <meta name="color-scheme" content="light dark" />
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="icon" type="image/png" sizes="32x32" href="/favicon.png" />
    <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
    <meta name="application-name" content="AnteikuNET" />
    <meta name="apple-mobile-web-app-title" content="AnteikuNET" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="theme-color" media="(prefers-color-scheme: light)" content={hex(light.base)} />
    <meta name="theme-color" media="(prefers-color-scheme: dark)" content={hex(dark.base)} />
    <style id="anteikunet-tokens">{TOKENS}</style>
  </>
)

export default SiteHead
