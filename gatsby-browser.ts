import { listenForInstall } from "./src/lib/install"

// Listen before hydration so even an early browser prompt can be used by the button.
export function onClientEntry() {
  listenForInstall()
  if (process.env.NODE_ENV === "production" && window.isSecureContext && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // The live dashboard and manual install instructions still work without offline access.
    })
  }
}
