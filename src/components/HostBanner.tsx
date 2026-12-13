import * as React from "react"
import { useLanguage } from "./Language"

export default function HostBanner() {
  const { t } = useLanguage()
  return (
    <aside className="host-banner" aria-labelledby="host-name">
      <div className="host-banner__portrait">
        <img src="/sergio-and-edwin.webp" width="512" height="560"
          alt={t("Sergio and Edwin smiling by a fountain", "Sergio y Edwin sonriendo junto a una fuente")} />
      </div>
      <div className="host-banner__identity" id="host-name">
        <span>{t("Your hosts", "Tus anfitriones")}</span>
        <strong>{t("Sergio & Edwin", "Sergio y Edwin")}</strong>
      </div>
      <p>{t(
        "Welcome to our home! We’re Sergio, an engineer, and Edwin, a writer. There’s always room for you at our table. If you’d like to see what we’ve created, just ask!",
        "¡Te damos la bienvenida a nuestra casa! Somos Sergio, ingeniero, y Edwin, escritor. En nuestra mesa siempre hay un lugar para ti. Si quieres ver lo que hemos creado, ¡avísanos!",
      )}</p>
    </aside>
  )
}
