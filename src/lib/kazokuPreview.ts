export const studioKazoku = "https://192.168.1.81/kazoku/"

// In development, leave Gatsby entirely before rendering the real sign-in form.
// The installed build always uses its own origin, including anteiku.home.
export function openStudioFromDev() {
  return process.env.NODE_ENV === "development" && process.env.GATSBY_KAZOKU_DEMO !== "1"
}

export function localKazokuPreview() {
  return process.env.NODE_ENV === "development" && process.env.GATSBY_KAZOKU_DEMO === "1" &&
    typeof window !== "undefined" && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname)
}
