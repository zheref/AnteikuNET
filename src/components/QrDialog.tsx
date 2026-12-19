import * as React from "react"
import { useLanguage } from "./Language"
import QrCode from "./QrCode"

export interface QrDialogProps {
  /** DOM id prefix, unique per card. */
  id: string
  serviceName: string
  /** The resolved exp:// URL the QR code encodes. */
  url: string
  onClose(): void
}

/**
 * A modal showing the live QR code for an Expo Go launch URL. Escape and a
 * backdrop click close it, like the install dialog.
 */
const QrDialog: React.FC<QrDialogProps> = ({ id, serviceName, url, onClose }) => {
  const { t } = useLanguage()
  const dialog = React.useRef<HTMLDialogElement>(null)
  const closeButton = React.useRef<HTMLButtonElement>(null)

  React.useEffect(() => {
    const node = dialog.current
    if (!node) return
    if (node.showModal) node.showModal()
    else node.open = true
    closeButton.current?.focus()
  }, [])

  const close = () => {
    const node = dialog.current
    if (node?.open && node.close) node.close()
    onClose()
  }

  return (
    <dialog
      ref={dialog}
      className="control__dialog qr__dialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-hint`}
      onCancel={event => {
        event.preventDefault()
        close()
      }}
      onClick={event => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <div className="qr__content">
        <h2 id={`${id}-title`} className="qr__title">{serviceName}</h2>
        <p id={`${id}-hint`} className="qr__hint">
          {t("Scan with your iPhone Camera to open in Expo Go", "Escanea con la cámara de tu iPhone para abrir en Expo Go")}
        </p>
        <div className="qr__frame">
          <QrCode value={url} label={t(`QR code for ${serviceName}`, `Código QR de ${serviceName}`)} />
        </div>
        <code className="qr__url">{url}</code>
        <button type="button" className="control__button qr__close" ref={closeButton} onClick={close}>
          {t("Close", "Cerrar")}
        </button>
      </div>
    </dialog>
  )
}

export default QrDialog
