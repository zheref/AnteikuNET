interface InstallPrompt extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>
}

type InstallState = "manual" | "available" | "prompting" | "installed"
let state: InstallState = "manual"
let pending: InstallPrompt | undefined
const listeners = new Set<() => void>()

function changeState(next: InstallState) {
  state = next
  listeners.forEach(listener => listener())
}

export const installState = () => state
export function subscribeToInstall(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function listenForInstall() {
  const display = window.matchMedia("(display-mode: standalone), (display-mode: minimal-ui)")
  function installed() {
    pending = undefined
    changeState("installed")
  }
  function capture(event: Event) {
    if (state === "installed") return
    event.preventDefault()
    pending = event as InstallPrompt
    changeState("available")
  }
  if (display.matches || (navigator as Navigator & { standalone?: boolean }).standalone) installed()
  const onDisplay = () => { if (display.matches) installed() }
  display.addEventListener("change", onDisplay)
  window.addEventListener("beforeinstallprompt", capture)
  window.addEventListener("appinstalled", installed)
  return () => {
    window.removeEventListener("beforeinstallprompt", capture)
    window.removeEventListener("appinstalled", installed)
    display.removeEventListener("change", onDisplay)
    pending = undefined
    changeState("manual")
  }
}

// A prompt is single-use and must run synchronously inside the user's click.
export async function promptForInstall(): Promise<"manual" | "accepted" | "dismissed"> {
  const event = pending
  if (!event) return "manual"
  pending = undefined
  changeState("prompting")
  try {
    await event.prompt()
    const { outcome } = await event.userChoice
    if (outcome === "accepted") changeState("installed")
    return outcome
  } catch {
    return "manual"
  } finally {
    if (installState() === "prompting") changeState("manual")
  }
}

export function installSteps(agent: string, touchPoints: number, language: "en" | "es" = "en"): string[] {
  if (/iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && touchPoints > 1)) {
    if (language === "es") return [
      "Abre esta página en Safari. Si aparece un aviso de certificado, pide al anfitrión que te ayude a verificarlo antes de continuar.",
      "Toca Compartir y elige Agregar a inicio.",
      "Comprueba que aparezca la taza de café. Activa Abrir como app web si aparece y toca Agregar.",
    ]
    return [
      "Open this page in Safari. If you see a certificate warning, ask your host to verify the certificate before continuing.",
      "Tap Share and choose Add to Home Screen.",
      "Look for the coffee cup icon. Turn on Open as Web App if shown, then tap Add.",
    ]
  }
  if (/Android/.test(agent)) {
    if (language === "es") return ["Abre esta página en Chrome y toca el menú ⋮.", "Elige Agregar a la pantalla principal y luego Instalar.", "Toca Instalar para confirmar."]
    return ["Open this page in Chrome and tap the ⋮ menu.", "Choose Add to Home screen, then Install.", "Tap Install to confirm."]
  }
  if (/Edg\//.test(agent)) {
    if (language === "es") return ["En Edge, abre el menú … y elige Aplicaciones.", "Elige Instalar AnteikuNET o Instalar este sitio como aplicación.", "Selecciona Instalar para confirmar."]
    return ["In Edge, open the … menu and choose Apps.", "Choose Install AnteikuNET or Install this site as an app.", "Select Install to confirm."]
  }
  if (/Macintosh/.test(agent) && !/Chrome\//.test(agent)) {
    if (language === "es") return ["Abre esta página en Safari en macOS Sonoma o posterior.", "Elige Archivo → Agregar al Dock.", "Selecciona Agregar para confirmar."]
    return ["Open this page in Safari on macOS Sonoma or later.", "Choose File → Add to Dock.", "Select Add to confirm."]
  }
  if (language === "es") return ["Abre esta página en Chrome.", "Haz clic en el icono de instalación de la barra de direcciones o elige Instalar página como aplicación en el menú ⋮.", "Selecciona Instalar para confirmar."]
  return ["Open this page in Chrome.", "Click the install icon in the address bar or choose Cast, save, and share → Install page as app from the ⋮ menu.", "Select Install to confirm."]
}
