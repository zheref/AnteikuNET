import * as React from "react"
import { render, screen } from "@testing-library/react"
import "@testing-library/jest-dom"
import NotFoundPage, { Head } from "../../pages/404"

test("renders the not-found heading and a link home on a glass surface", () => {
  const { container } = render(<NotFoundPage {...({} as any)} />)
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Page not found")
  expect(screen.getByRole("link", { name: "Go home" })).toHaveAttribute("href", "/")
  expect(container.querySelector(".notice")).not.toBeNull()
})

test("sets the not-found title", () => {
  render(<Head {...({} as any)} />)
  expect(document.querySelector("title")).toHaveTextContent("Not found")
})
