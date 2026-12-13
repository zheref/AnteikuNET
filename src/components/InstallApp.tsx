import * as React from "react"
import { installState, installSteps, promptForInstall, subscribeToInstall } from "../lib/install"

const InstallApp: React.FC = () => {
  const state = React.useSyncExternalStore(subscribeToInstall, installState, () => "manual")
  const [help, setHelp] = React.useState(false)
  const dialog = React.useRef<HTMLDialogElement>(null)
  const trigger = React.useRef<HTMLButtonElement>(null)

  React.useEffect(() => {
    if (help && dialog.current) {
      if (dialog.current.showModal) dialog.current.showModal()
      else dialog.current.open = true
    }
  }, [help])

  if (state === "installed") return null
  const close = () => {
    setHelp(false)
    trigger.current?.focus()
  }
  const install = async () => {
    if (state === "prompting") return
    if (state === "available") {
      if (help) close()
      if (await promptForInstall() !== "manual") return
    }
    setHelp(true)
  }
  return (
    <div className="install">
      <button type="button" className="control__button install__trigger" ref={trigger}
        aria-label="Install app" title="Install AnteikuNET" aria-haspopup="dialog"
        aria-disabled={state === "prompting" || undefined} onClick={install}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3v12m-5-5 5 5 5-5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
        </svg>
        <span>Install<span className="install__suffix"> app</span></span>
      </button>
      {help && (
        <dialog className="control__dialog install__dialog" ref={dialog} aria-labelledby="install-title"
          onCancel={close} onClick={event => { if (event.target === event.currentTarget) close() }}>
          <div className="install__content">
            <img src="/icons/app-192.png" width="76" height="76" alt="" />
            <h2 id="install-title">Install AnteikuNET</h2>
            <button type="button" className="install__close" aria-label="Close" onClick={close}>
              <svg width="18" height="18" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M4 4l12 12M4 16 16 4" />
              </svg>
            </button>
            {window.isSecureContext === false && (
              <p className="install__notice">For full app support, open the dashboard at its secure HTTPS address first. This page uses HTTP.</p>
            )}
            <ol>
              {installSteps(navigator.userAgent, navigator.maxTouchPoints).map(step => <li key={step}>{step}</li>)}
            </ol>
            <button type="button" className="control__button install__done" onClick={state === "available" ? install : close}>
              {state === "available" ? "Install app" : "Got it"}
            </button>
          </div>
        </dialog>
      )}
    </div>
  )
}
export default InstallApp
