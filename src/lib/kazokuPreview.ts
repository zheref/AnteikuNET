// Gatsby serves synthetic examples only in development on the loopback interface.
export function localKazokuPreview() {
  return process.env.NODE_ENV === "development" && typeof window !== "undefined" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname)
}
