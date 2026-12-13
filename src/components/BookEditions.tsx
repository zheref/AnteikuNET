import * as React from "react"
import { useLanguage } from "./Language"

const title = "La culpa fue de Eva"
const author = "Edwin Arenas"

export default function BookEditions() {
  const { t } = useLanguage()
  const editions = [
    {
      format: t("Kindle eBook", "Libro digital"),
      icon: "/icons/ebook.svg",
      href: "https://www.amazon.com/dp/B0GRV7LJLW?ref_=ppx_hzsearch_conn_dt_b_fed_digi_asin_title_351_1",
    },
    {
      format: t("Print edition", "Libro impreso"),
      icon: "/icons/print-book.svg",
      href: "https://www.amazon.com/dp/B0GP6RFYRT?ref_=ppx_hzsearch_conn_dt_b_fed_asin_title_2",
    },
  ]

  return (
    <section className="group" aria-labelledby="book-heading">
      <div className="books-intro">
        <h2 id="book-heading">{t("Read Edwin’s book", "Lee el libro de Edwin")}</h2>
        <p>{t(
          "Download the eBook or order a print copy. We hope you enjoy it over a cup of coffee.",
          "Descarga el libro digital o pide tu ejemplar impreso. ¡Que disfrutes la lectura con un buen café!",
        )}</p>
      </div>
      <ul role="list">
        {editions.map(({ format, icon, href }, index) => (
          <li className="card book-card" key={href} style={{ "--card-index": index } as React.CSSProperties}>
            <div className="card__icon" aria-hidden="true">
              <img src={icon} width="52" height="52" alt="" />
            </div>
            <div className="card__body">
              <h3 className="card__name">
                <a className="card__link" href={href} rel="noreferrer" aria-label={`${title} · ${format} · Amazon`}>
                  <span lang="es">{title}</span>
                </a>
              </h3>
              <p className="card__description">{author}</p>
            </div>
            <svg className="card__arrow" aria-hidden="true" viewBox="0 0 24 24" width="20" height="20"
              fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 18 18 6M6 6h12v12" />
            </svg>
            <div className="card__footer">
              <span className="card__port">{format}</span>
              <code className="card__address-text">amazon.com</code>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
