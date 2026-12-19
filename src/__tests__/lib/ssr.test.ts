import type { RenderBodyArgs } from "gatsby"
import { onRenderBody } from "../../lib/ssr"
import * as gatsbySsr from "../../../gatsby-ssr"

test("every page's <html> declares its language as English", () => {
  const setHtmlAttributes = jest.fn()
  onRenderBody?.({ setHtmlAttributes } as unknown as RenderBodyArgs, {} as never)
  expect(setHtmlAttributes).toHaveBeenCalledWith({ lang: "en" })
})

test("gatsby-ssr.tsx hands Gatsby that same hook", () => {
  expect(gatsbySsr.onRenderBody).toBe(onRenderBody)
})
