import * as React from "react"
import { Link, HeadFC, PageProps } from "gatsby"
import Layout from "../components/Layout"
import SiteHead from "../components/SiteHead"

const NotFoundPage: React.FC<PageProps> = () => (
  <Layout>
    <section className="notice" aria-labelledby="not-found-title">
      <p className="masthead__eyebrow">404</p>
      <h1 className="notice__title" id="not-found-title">
        Page not found
      </h1>
      <p className="notice__text">Nothing on AnteikuNET lives at this address.</p>
      <Link className="button" to="/">
        Go home
      </Link>
    </section>
  </Layout>
)

export default NotFoundPage

export const Head: HeadFC = () => <SiteHead title="Not found · AnteikuNET" />
