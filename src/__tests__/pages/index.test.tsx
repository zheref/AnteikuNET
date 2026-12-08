import * as React from "react"
import { render, screen } from "@testing-library/react"
import "@testing-library/jest-dom"
import IndexPage, { Head } from "../../pages/index"

test("renders the starter home page heading", () => {
  render(<IndexPage {...({} as any)} />)
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Congratulations")
})

test("sets the home page title", () => {
  render(<Head {...({} as any)} />)
  expect(document.querySelector("title")).toHaveTextContent("Home Page")
})
