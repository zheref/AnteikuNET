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
    <meta name="theme-color" media="(prefers-color-scheme: light)" content={hex(light.base)} />
    <meta name="theme-color" media="(prefers-color-scheme: dark)" content={hex(dark.base)} />
    <style id="anteikunet-tokens">{TOKENS}</style>
  </>
)

export default SiteHead
