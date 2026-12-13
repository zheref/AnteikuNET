import * as React from "react"
import { Link, HeadFC, PageProps } from "gatsby"
import { useLanguage } from "../components/Language"
import Layout from "../components/Layout"
import SiteHead from "../components/SiteHead"

function MissingPage() {
  const { t } = useLanguage()
  return (
    <section className="notice" aria-labelledby="not-found-title">
      <p className="masthead__eyebrow">404</p>
      <h1 className="notice__title" id="not-found-title">
        {t("Page not found", "Página no encontrada")}
      </h1>
      <p className="notice__text">{t("Nothing on AnteikuNET lives at this address.", "No hay nada en esta dirección de AnteikuNET.")}</p>
      <Link className="button" to="/">
        {t("Go home", "Volver al inicio")}
      </Link>
    </section>
  )
}

const NotFoundPage: React.FC<PageProps> = () => <Layout><MissingPage /></Layout>

export default NotFoundPage

export const Head: HeadFC = () => <SiteHead title="Not found · AnteikuNET" />
