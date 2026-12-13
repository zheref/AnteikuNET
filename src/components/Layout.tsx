import * as React from "react"
import "../styles/global.css"
import { LanguageProvider } from "./Language"

/** The ambient backdrop the glass refracts, and the page frame. */
const Layout: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="page">
    <div className="ambient" aria-hidden="true">
      <span className="ambient__field ambient__field--1" />
      <span className="ambient__field ambient__field--2" />
      <span className="ambient__field ambient__field--3" />
    </div>
    <main className="page__main"><LanguageProvider>{children}</LanguageProvider></main>
  </div>
)

export default Layout
