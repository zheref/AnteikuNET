import * as React from "react"
import { cssVariables } from "../theme/cssVariables"

const TOKENS = cssVariables()

/** Shared document head: title, colour-scheme hints and the token sheet. */
const SiteHead: React.FC<{ title: string; description?: string }> = ({ title, description }) => (
  <>
    <title>{title}</title>
    {description ? <meta name="description" content={description} /> : null}
    <meta name="color-scheme" content="light dark" />
    <meta name="theme-color" media="(prefers-color-scheme: light)" content="#ecf0f7" />
    <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0b0d14" />
    <style id="anteikunet-tokens">{TOKENS}</style>
  </>
)

export default SiteHead
