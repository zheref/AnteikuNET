import * as React from "react"
import type { HeadFC, PageProps } from "gatsby"
import Layout from "../components/Layout"
import BookEditions from "../components/BookEditions"
import ServiceCollection from "../components/ServiceCollection"
import SiteHead from "../components/SiteHead"
import servicesData from "../data/services.json"
import { parseServices } from "../lib/services"

/** Parsed once at module load: a malformed data file fails the build (AC-6). */
export const services = parseServices(servicesData)

const IndexPage: React.FC<PageProps> = () => (
  <Layout>
    <ServiceCollection services={services} hostname={servicesData.lanHost}>
      <BookEditions />
    </ServiceCollection>
  </Layout>
)

export default IndexPage

export const Head: HeadFC = () => (
  <SiteHead title="AnteikuNET" description="The services running on the home network, with live status." />
)
