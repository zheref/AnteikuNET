import * as React from "react"
import type { HeadFC, PageProps } from "gatsby"
import Layout from "../components/Layout"
import ServiceCollection from "../components/ServiceCollection"
import SiteHead from "../components/SiteHead"
import servicesData from "../data/services.json"
import { parseServices } from "../lib/services"

/** Parsed once at module load: a malformed data file fails the build (AC-6). */
export const services = parseServices(servicesData)

const IndexPage: React.FC<PageProps> = () => (
  <Layout>
    <header className="masthead">
      <p className="masthead__eyebrow">Mac Studio · Intranet</p>
      <h1 className="masthead__title">AnteikuNET</h1>
      <p className="masthead__lede">Every service on this machine, one address away.</p>
    </header>
    <ServiceCollection services={services} />
  </Layout>
)

export default IndexPage

export const Head: HeadFC = () => (
  <SiteHead title="AnteikuNET" description="The services running on the Mac Studio, with live status." />
)
