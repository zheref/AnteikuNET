import * as React from "react"
import QRCode from "qrcode"

// Jest's jsdom environment lacks TextEncoder, which qrcode uses to encode the
// URL; real browsers and Gatsby's SSR provide it. This UTF-8 fallback keeps the
// browser bundle free of Node's "util" module.
if (typeof globalThis.TextEncoder === "undefined") {
  class FallbackTextEncoder {
    encode(input = ""): Uint8Array {
      const bytes: number[] = []
      for (const char of String(input)) {
        let point = char.codePointAt(0) as number
        if (point < 0x80) bytes.push(point)
        else if (point < 0x800) bytes.push(0xc0 | (point >> 6), 0x80 | (point & 0x3f))
        else if (point < 0x10000) bytes.push(0xe0 | (point >> 12), 0x80 | ((point >> 6) & 0x3f), 0x80 | (point & 0x3f))
        else bytes.push(0xf0 | (point >> 18), 0x80 | ((point >> 12) & 0x3f), 0x80 | ((point >> 6) & 0x3f), 0x80 | (point & 0x3f))
      }
      return new Uint8Array(bytes)
    }
  }
  Object.assign(globalThis, { TextEncoder: FallbackTextEncoder })
}

/** Quiet-zone width in modules on every side (the QR spec asks for 4; 2+ is enough with the white frame). */
const QUIET_ZONE = 4

/**
 * A QR code drawn offline as plain React SVG rectangles from qrcode's module
 * matrix: no network request, no injected markup, crisp at any size.
 * Always dark modules on white, so a phone camera reads it in either theme.
 */
export const QrCode: React.FC<{ value: string; label: string }> = ({ value, label }) => {
  const { size, dark } = React.useMemo(() => {
    const { modules } = QRCode.create(value, { errorCorrectionLevel: "M" })
    const cells: Array<[number, number]> = []
    for (let row = 0; row < modules.size; row++) {
      for (let col = 0; col < modules.size; col++) {
        if (modules.data[row * modules.size + col]) cells.push([col, row])
      }
    }
    return { size: modules.size, dark: cells }
  }, [value])
  const extent = size + QUIET_ZONE * 2
  return (
    <svg
      className="qr__code"
      viewBox={`0 0 ${extent} ${extent}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
      data-modules={size}
    >
      <rect width={extent} height={extent} fill="#ffffff" />
      <path
        fill="#111111"
        d={dark.map(([x, y]) => `M${x + QUIET_ZONE} ${y + QUIET_ZONE}h1v1h-1z`).join("")}
      />
    </svg>
  )
}

export default QrCode
