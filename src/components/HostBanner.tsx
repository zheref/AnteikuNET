import * as React from "react"
import { useLanguage } from "./Language"

export default function HostBanner() {
  const { t } = useLanguage()
  return (
    <aside className="host-banner" aria-labelledby="host-name">
      <div className="host-banner__portrait">
        <img src="/sergio-daniel.webp" width="1364" height="1303" alt="" />
      </div>
      <div className="host-banner__identity" id="host-name">
        <span>{t("Your host", "Tu anfitrión")}</span>
        <strong>Sergio Daniel</strong>
      </div>
      <p>{t(
        "I’m a mobile engineer from Medellín. I’ve spent over a decade building iOS and Android apps. Here are a few projects I’m working on.",
        "Soy ingeniero de software de Medellín. Llevo más de diez años creando apps para iOS y Android. Aquí te comparto algunos de mis proyectos.",
      )}</p>
    </aside>
  )
}
