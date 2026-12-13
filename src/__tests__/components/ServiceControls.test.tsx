import * as React from "react"
import { act, fireEvent, render, screen, within } from "@testing-library/react"
import ControlPanel from "../../components/ControlPanel"
import ServiceCard from "../../components/ServiceCard"
import ServiceCollection from "../../components/ServiceCollection"
import type { ApiFetch, ControlStatus } from "../../lib/control"
import { parseServices } from "../../lib/services"

function reply(status: number, body?: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (body === undefined) throw new SyntaxError("no body")
      return body
    },
  } as Response
}

/** A stand-in for the intranet server's /api/ (ops/intranet/api.mts), with the same answers. */
function fakeServer() {
  const state = {
    supported: true,
    credentialsReady: true,
    available: true,
    signedIn: false,
    services: { filo: "running" } as Record<string, string>,
    actionStatus: 200,
    actionDelay: null as Promise<void> | null,
  }
  const calls: string[] = []
  const apiFetch: ApiFetch = async (url, init = {}) => {
    const method = init.method ?? "GET"
    calls.push(`${method} ${url}`)
    if (!state.supported) return reply(404, "Not Found")
    if (url === "/api/control") {
      return reply(200, {
        credentials: state.credentialsReady ? { ready: true } : { ready: false, reason: "no dashboard credentials are set" },
        signedIn: state.signedIn,
        csrf: state.signedIn ? "tok" : null,
        control: state.available ? { available: true } : { available: false, reason: "The owner is not logged in to the Mac Studio." },
        services: Object.entries(state.services).map(([id, s]) => ({ id, state: s })),
      })
    }
    if (url === "/api/session" && method === "POST") {
      const { user, password } = JSON.parse(String(init.body))
      if (user === "owner" && password === "right-value") {
        state.signedIn = true
        return reply(200, { signedIn: true, csrf: "tok" })
      }
      return reply(401, { error: "Wrong user name or password." })
    }
    if (url === "/api/session" && method === "DELETE") {
      state.signedIn = false
      return reply(204)
    }
    const match = /^\/api\/control\/([^/]+)\/([^/]+)$/.exec(url)
    if (match && method === "POST") {
      if (state.actionDelay) await state.actionDelay
      if (state.actionStatus === 401 || !state.signedIn) {
        state.signedIn = false
        return reply(401, { error: "Sign in to control services." })
      }
      if ((init.headers as Record<string, string>)["X-CSRF-Token"] !== "tok") return reply(403, { error: "CSRF" })
      const next = match[2] === "stop" ? "stopped" : "running"
      state.services[match[1]] = next
      return reply(200, { id: match[1], action: match[2], state: next })
    }
    return reply(404, { error: "Not found." })
  }
  return { state, calls, apiFetch }
}

const services = parseServices({
  services: [
    { name: "Filo", icon: "📁", address: "http://{host}:3070/", wan: "https://filo.instarti.us/", description: "Filo web app." },
    { name: "Almighty", icon: "🔭", address: "http://{host}:4777/", description: "Not controllable." },
    { name: "Later", icon: "⏳", description: "Not served yet.", active: false },
  ],
})

const flush = () => act(async () => {})
const card = (name: string) => screen.getByRole("heading", { name }).closest("li") as HTMLElement

async function renderCollection(server = fakeServer(), fetchImpl = jest.fn(() => Promise.resolve())) {
  render(<ServiceCollection services={services} fetchImpl={fetchImpl} apiFetch={server.apiFetch} />)
  await flush()
  return { server, fetchImpl }
}

async function signInAs(password = "right-value") {
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
  fireEvent.change(screen.getByLabelText("User name"), { target: { value: " owner " } })
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: password } })
  fireEvent.click(within(screen.getByRole("region", { name: "Service controls" })).getAllByRole("button", { name: "Sign in" })[0])
  await flush()
}

test("a visitor sees the dashboard and a sign-in, and no card has controls (OQ-2, AC-1)", async () => {
  await renderCollection()
  const panel = screen.getByRole("region", { name: "Service controls" })
  expect(within(panel).getByText("Sign in to start, stop or restart services.")).toBeInTheDocument()
  expect(within(card("Filo")).queryByRole("button")).toBeNull()
})

test("signing in opens a labelled form, focuses the user name, and reports a wrong value", async () => {
  await renderCollection()
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
  expect(screen.getByLabelText("User name")).toHaveFocus()
  expect(screen.getByLabelText("User name")).toHaveAttribute("autocomplete", "username")
  expect(screen.getByLabelText("Password")).toHaveAttribute("type", "password")
  expect(screen.getByLabelText("Password")).toHaveAttribute("autocomplete", "current-password")
  fireEvent.change(screen.getByLabelText("User name"), { target: { value: "owner" } })
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "wrong-value" } })
  fireEvent.submit(screen.getByLabelText("Password").closest("form") as HTMLFormElement)
  await flush()
  expect(screen.getByRole("alert")).toHaveTextContent("Wrong user name or password.")
  expect(screen.getByLabelText("Password")).toHaveValue("")
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
  expect(screen.queryByLabelText("Password")).toBeNull()
})

test("the signed-in owner gets Start, Stop and Restart only on listed, served cards", async () => {
  await renderCollection()
  await signInAs()
  expect(screen.getByText("Signed in. Start, stop or restart a service from its card.")).toBeInTheDocument()
  const filo = within(card("Filo"))
  expect(filo.getByRole("group", { name: "Control Filo" })).toBeInTheDocument()
  expect(filo.getByRole("button", { name: "Start Filo" })).toHaveAttribute("aria-disabled", "true")
  expect(filo.getByRole("button", { name: "Stop Filo" })).not.toHaveAttribute("aria-disabled")
  expect(filo.getByRole("button", { name: "Restart Filo" })).not.toHaveAttribute("aria-disabled")
  expect(within(card("Almighty")).queryByRole("button")).toBeNull()
  expect(within(card("Later")).queryByRole("button")).toBeNull()
})

test("stopping a service shows progress, then the result, and re-checks reachability at once (AC-2, SC-1)", async () => {
  let release: () => void = () => {}
  const server = fakeServer()
  server.state.actionDelay = new Promise<void>(r => (release = r))
  const { fetchImpl } = await renderCollection(server)
  await signInAs()
  const checksBefore = fetchImpl.mock.calls.length
  fireEvent.click(screen.getByRole("button", { name: "Stop Filo" }))
  await flush()
  const filo = within(card("Filo"))
  expect(filo.getByRole("status")).toHaveTextContent("Stopping…")
  for (const name of ["Start Filo", "Stop Filo", "Restart Filo"]) expect(filo.getByRole("button", { name })).toHaveAttribute("aria-disabled", "true")
  // A second press while it runs sends nothing.
  fireEvent.click(filo.getByRole("button", { name: "Restart Filo" }))
  release()
  await flush()
  expect(server.calls.filter(c => c.startsWith("POST /api/control/"))).toEqual(["POST /api/control/filo/stop"])
  expect(filo.getByRole("status")).toHaveTextContent("Stopped.")
  expect(filo.getByRole("button", { name: "Start Filo" })).not.toHaveAttribute("aria-disabled")
  expect(filo.getByRole("button", { name: "Stop Filo" })).toHaveAttribute("aria-disabled", "true")
  expect(server.calls).toContain("POST /api/control/filo/stop")
  expect(fetchImpl.mock.calls.length).toBeGreaterThan(checksBefore)

  fireEvent.click(filo.getByRole("button", { name: "Start Filo" }))
  await flush()
  expect(filo.getByRole("status")).toHaveTextContent("Started.")
})

test("a lapsed session sends the page back to sign-in, with the server's words on the card", async () => {
  const { server } = await renderCollection()
  await signInAs()
  server.state.actionStatus = 401
  fireEvent.click(screen.getByRole("button", { name: "Restart Filo" }))
  await flush()
  expect(screen.getByText("Sign in to start, stop or restart services.")).toBeInTheDocument()
  expect(within(card("Filo")).queryByRole("button")).toBeNull()
})

test("signing out removes the controls", async () => {
  const { server } = await renderCollection()
  await signInAs()
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }))
  await flush()
  expect(server.calls).toContain("DELETE /api/session")
  expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument()
  expect(within(card("Filo")).queryByRole("button")).toBeNull()
})

test("says plainly why control is unavailable, off or unsupported (AC-6, AC-7)", async () => {
  const offline = fakeServer()
  offline.state.available = false
  const first = render(<ServiceCollection services={services} fetchImpl={jest.fn(() => Promise.resolve())} apiFetch={offline.apiFetch} />)
  await flush()
  expect(screen.getByRole("region", { name: "Service controls" }).querySelector("[role=status]")).toHaveTextContent(
    "The owner is not logged in to the Mac Studio.",
  )
  expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull()
  first.unmount()

  const unset = fakeServer()
  unset.state.credentialsReady = false
  const second = render(<ServiceCollection services={services} fetchImpl={jest.fn(() => Promise.resolve())} apiFetch={unset.apiFetch} />)
  await flush()
  expect(screen.getByText("Service controls are off: No dashboard credentials are set.")).toHaveAttribute("role", "status")
  second.unmount()

  const old = fakeServer()
  old.state.supported = false
  render(<ServiceCollection services={services} fetchImpl={jest.fn(() => Promise.resolve())} apiFetch={old.apiFetch} />)
  await flush()
  expect(screen.getByText("This server does not offer service controls.")).toHaveAttribute("role", "status")
})

test("while signed in, the page follows launchd's state on the status interval", async () => {
  jest.useFakeTimers()
  try {
    const server = fakeServer()
    render(<ServiceCollection services={services} fetchImpl={jest.fn(() => Promise.resolve())} apiFetch={server.apiFetch} intervalMs={1000} />)
    await flush()
    await signInAs()
    server.state.services.filo = "stopped"
    await act(async () => {
      jest.advanceTimersByTime(1000)
    })
    await flush()
    expect(within(card("Filo")).getByRole("button", { name: "Start Filo" })).not.toHaveAttribute("aria-disabled")
  } finally {
    jest.useRealTimers()
  }
})

test("the panel renders nothing until the first status read settles", () => {
  const { container } = render(
    <ControlPanel status={null} signingIn={false} signInError={null} onSignIn={async () => true} onSignOut={async () => {}} />,
  )
  expect(container).toBeEmptyDOMElement()
})

test("the panel keeps sign-out reachable while control is unavailable, and shows sign-in progress", async () => {
  const status: ControlStatus = {
    supported: true,
    credentialsReady: true,
    signedIn: true,
    csrf: "t",
    available: false,
    reason: "Unavailable.",
    services: {},
  }
  const onSignOut = jest.fn(async () => {})
  const { rerender } = render(<ControlPanel status={status} signingIn={false} signInError={null} onSignIn={async () => true} onSignOut={onSignOut} />)
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }))
  expect(onSignOut).toHaveBeenCalled()
  const signedOut = { ...status, signedIn: false, csrf: null, available: true, reason: null }
  rerender(<ControlPanel status={signedOut} signingIn signInError={null} onSignIn={async () => false} onSignOut={onSignOut} />)
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
  expect(screen.getByRole("button", { name: "Signing in…" })).toHaveAttribute("aria-disabled", "true")
})

test("a card shows no controls for an inactive entry even when handed some", () => {
  const later = services[2]
  render(
    <ul>
      <ServiceCard
        service={later}
        href={null}
        status="inactive"
        index={0}
        controls={{ state: null, pending: null, message: "", onAction: () => {} }}
      />
    </ul>,
  )
  expect(screen.queryByRole("button")).toBeNull()
})

test("focus is never dropped: Sign out after signing in, Sign in after Cancel or signing out, the pressed button after an action", async () => {
  await renderCollection()
  await signInAs()
  expect(screen.getByRole("button", { name: "Sign out" })).toHaveFocus()
  const stop = screen.getByRole("button", { name: "Stop Filo" })
  stop.focus()
  fireEvent.click(stop)
  await flush()
  expect(stop).toHaveFocus()
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }))
  await flush()
  expect(screen.getByRole("button", { name: "Sign in" })).toHaveFocus()
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
  expect(screen.getByRole("button", { name: "Sign in" })).toHaveFocus()
})

test("a sign-in error is tied to the fields and cleared when the form is dismissed and reopened", async () => {
  await renderCollection()
  await signInAs("wrong-value")
  const alert = screen.getByRole("alert")
  expect(screen.getByLabelText("Password")).toHaveAttribute("aria-invalid", "true")
  expect(screen.getByLabelText("Password")).toHaveAttribute("aria-describedby", alert.id)
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
  expect(screen.queryByRole("alert")).toBeNull()
  expect(screen.getByLabelText("Password")).not.toHaveAttribute("aria-invalid")
})

test("dismissing the sign-in dialog returns focus and clears the password", async () => {
  await renderCollection()
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
  const dialog = screen.getByRole("dialog", { name: "Sign in to manage services" })
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "unsent" } })
  fireEvent(dialog, new Event("cancel", { cancelable: true }))
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(screen.getByRole("button", { name: "Sign in" })).toHaveFocus()
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
  expect(screen.getByLabelText("Password")).toHaveValue("")
})

test("WAN checks only public URLs and never offers LAN actions to a signed-in owner", async () => {
  const { fetchImpl } = await renderCollection()
  await signInAs()
  expect(fetchImpl).not.toHaveBeenCalledWith("https://filo.instarti.us/", expect.anything())
  fetchImpl.mockClear()
  fireEvent.click(screen.getByRole("button", { name: "WAN" }))
  expect(within(card("Filo")).getByText("Checking")).toBeInTheDocument()
  await flush()
  expect(fetchImpl).toHaveBeenCalledTimes(1)
  expect(fetchImpl).toHaveBeenCalledWith("https://filo.instarti.us/", expect.objectContaining({ credentials: "omit" }))
  expect(within(card("Filo")).queryByRole("button")).toBeNull()
  expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "LAN" }))
  await flush()
  expect(within(card("Filo")).getByRole("button", { name: "Stop Filo" })).toBeInTheDocument()
})
