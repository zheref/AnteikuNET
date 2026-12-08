import * as React from "react"
import { act, render, screen } from "@testing-library/react"
import { StatusTarget, useServiceStatus } from "../../hooks/useServiceStatus"
import type { FetchLike } from "../../lib/reachability"

const Probe: React.FC<{ targets: StatusTarget[]; fetchImpl: FetchLike; intervalMs?: number }> = props => {
  const { statuses, lastChecked } = useServiceStatus(props.targets, props)
  return (
    <div>
      {props.targets.map(t => (
        <span key={t.id} data-testid={t.id}>
          {statuses[t.id]}
        </span>
      ))}
      <span data-testid="checked">{lastChecked ? "yes" : "no"}</span>
    </div>
  )
}

const flush = () => act(async () => {})

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())

test("starts checking, then reports up and down (AC-2)", async () => {
  const fetchImpl = jest.fn((url: string) => (url.includes("down") ? Promise.reject(new Error()) : Promise.resolve()))
  render(
    <Probe
      fetchImpl={fetchImpl}
      targets={[
        { id: "a", url: "http://up/" },
        { id: "b", url: "http://down/" },
      ]}
    />,
  )
  expect(screen.getByTestId("a")).toHaveTextContent("checking")
  await flush()
  expect(screen.getByTestId("a")).toHaveTextContent("up")
  expect(screen.getByTestId("b")).toHaveTextContent("down")
  expect(screen.getByTestId("checked")).toHaveTextContent("yes")
})

test("re-checks on the interval and updates without a reload (AC-3)", async () => {
  let reachable = true
  const fetchImpl = jest.fn(() => (reachable ? Promise.resolve() : Promise.reject(new Error())))
  render(<Probe fetchImpl={fetchImpl} intervalMs={30_000} targets={[{ id: "a", url: "http://svc/" }]} />)
  await flush()
  expect(screen.getByTestId("a")).toHaveTextContent("up")

  reachable = false
  await act(async () => {
    jest.advanceTimersByTime(30_000)
  })
  expect(screen.getByTestId("a")).toHaveTextContent("down")

  reachable = true
  await act(async () => {
    jest.advanceTimersByTime(30_000)
  })
  expect(screen.getByTestId("a")).toHaveTextContent("up")
  expect(fetchImpl).toHaveBeenCalledTimes(3)
})

test("waits while a target's address is unresolved", async () => {
  const fetchImpl = jest.fn(() => Promise.resolve())
  render(<Probe fetchImpl={fetchImpl} targets={[{ id: "a", url: null }]} />)
  await flush()
  expect(fetchImpl).not.toHaveBeenCalled()
  expect(screen.getByTestId("a")).toHaveTextContent("checking")
})

test("skips ticks while the tab is hidden and re-checks when it returns", async () => {
  const fetchImpl = jest.fn(() => Promise.resolve())
  const visibility = jest.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")
  render(<Probe fetchImpl={fetchImpl} targets={[{ id: "a", url: "http://svc/" }]} />)
  await flush()
  expect(fetchImpl).not.toHaveBeenCalled()

  visibility.mockReturnValue("visible")
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"))
  })
  expect(fetchImpl).toHaveBeenCalledTimes(1)
  visibility.mockRestore()
})

test("stops polling when unmounted", async () => {
  const fetchImpl = jest.fn(() => Promise.resolve())
  const { unmount } = render(<Probe fetchImpl={fetchImpl} targets={[{ id: "a", url: "http://svc/" }]} />)
  await flush()
  unmount()
  jest.advanceTimersByTime(120_000)
  expect(fetchImpl).toHaveBeenCalledTimes(1)
})
