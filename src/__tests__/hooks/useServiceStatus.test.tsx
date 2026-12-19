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

test("a slow service never holds back a fast one's result (SC-2)", async () => {
  let release: () => void = () => {}
  const fetchImpl = jest.fn((url: string) =>
    url.includes("slow") ? new Promise<void>(resolve => (release = resolve)) : Promise.resolve(),
  )
  render(
    <Probe
      fetchImpl={fetchImpl}
      targets={[
        { id: "fast", url: "http://fast/" },
        { id: "slow", url: "http://slow/" },
      ]}
    />,
  )
  await flush()
  expect(screen.getByTestId("fast")).toHaveTextContent("up")
  expect(screen.getByTestId("slow")).toHaveTextContent("checking")
  await act(async () => release())
  expect(screen.getByTestId("slow")).toHaveTextContent("up")
})

test("an older run that settles late never overwrites a newer result (AC-3)", async () => {
  const pending: Array<(ok: boolean) => void> = []
  const fetchImpl = jest.fn(
    () => new Promise<void>((resolve, reject) => pending.push(ok => (ok ? resolve() : reject(new Error())))),
  )
  const visibility = jest.spyOn(document, "visibilityState", "get").mockReturnValue("visible")
  render(<Probe fetchImpl={fetchImpl} targets={[{ id: "a", url: "http://svc/" }]} />)
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"))
  })
  expect(pending).toHaveLength(2)
  await act(async () => pending[1](true))
  expect(screen.getByTestId("a")).toHaveTextContent("up")
  await act(async () => pending[0](false))
  expect(screen.getByTestId("a")).toHaveTextContent("up")
  visibility.mockRestore()
})

test("unmounting aborts checks in flight and ignores their results", async () => {
  const signals: AbortSignal[] = []
  const fetchImpl = jest.fn(
    (_url: string, init?: RequestInit) =>
      new Promise<void>((_resolve, reject) => {
        signals.push(init?.signal as AbortSignal)
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))
      }),
  )
  const errors = jest.spyOn(console, "error").mockImplementation(() => {})
  const { unmount } = render(<Probe fetchImpl={fetchImpl} targets={[{ id: "a", url: "http://svc/" }]} />)
  unmount()
  await flush()
  expect(signals).toHaveLength(1)
  expect(signals[0].aborted).toBe(true)
  expect(errors).not.toHaveBeenCalled()
  errors.mockRestore()
})

test("stops polling when unmounted", async () => {
  const fetchImpl = jest.fn(() => Promise.resolve())
  const { unmount } = render(<Probe fetchImpl={fetchImpl} targets={[{ id: "a", url: "http://svc/" }]} />)
  await flush()
  unmount()
  jest.advanceTimersByTime(120_000)
  expect(fetchImpl).toHaveBeenCalledTimes(1)
})

test("recheck checks every target at once, outside the interval (ANT#9 SC-1)", async () => {
  let reachable = true
  const fetchImpl = jest.fn(() => (reachable ? Promise.resolve() : Promise.reject(new Error())))
  let recheck: () => void = () => {}
  const Rechecker: React.FC = () => {
    const status = useServiceStatus([{ id: "a", url: "http://svc/" }], { fetchImpl, intervalMs: 60_000 })
    recheck = status.recheck
    return <span data-testid="a">{status.statuses.a}</span>
  }
  const { unmount } = render(<Rechecker />)
  await flush()
  expect(screen.getByTestId("a")).toHaveTextContent("up")
  reachable = false
  await act(async () => recheck())
  expect(screen.getByTestId("a")).toHaveTextContent("down")
  unmount()
  const calls = fetchImpl.mock.calls.length
  recheck()
  expect(fetchImpl.mock.calls.length).toBe(calls)
})
