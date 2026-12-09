# Service control

The signed-in owner can start, stop or restart a LAN service from its card. Source: ANT#9
(https://github.com/zheref/AnteikuNET/issues/9).

## Behaviour

- The dashboard stays open to everyone on the network. Only Start, Stop and Restart need a
  sign-in (OQ-2), with the dashboard's own user name and password, which are separate from
  Explore Almighty's (OQ-3).
- Controls appear only on the six LAN product cards in the fixed list (`CONTROLLABLE` in
  `ops/intranet/control.mts`, one launchd agent per card). Explore Almighty and AnteikuNET itself
  have none, and neither does an entry that is not served yet.
- Each card shows Start, Stop and Restart. Start is disabled while the service runs and Stop
  while it is stopped, and all three are disabled while an action is in flight. The card then
  says what happened ("Stopped.") and re-checks the status pill straight away, again after 4 s
  and again after 10 s, so the pill follows within the 30 s bound of ANT#1 SC-2.
- Start runs the existing build without rebuilding (OQ-5): it loads or kicks the agent that
  `lanctl` installed. Stop unloads the agent, as `lanctl down` does. Restart restarts the
  agent in place.
- Control works only while the owner is logged in to the Mac Studio (OQ-4). Otherwise, or when
  no sign-in is set up, or when the server is an older one without the API, a line above the
  cards says so and why.

```mermaid
flowchart LR
  page[Card buttons] -->|POST /api/control/id/action + cookie + X-CSRF-Token| api[api.mts]
  api -->|unknown id or action: 404, runs nothing| page
  api -->|no session: 401 / bad token or origin: 403 / no credentials: 503| page
  api --> ctl[control.mts]
  ctl -->|fixed argv, no shell| launchctl["launchctl bootstrap / kickstart / bootout gui/uid"]
  launchctl --> agents[com.zheref.lan.product.service]
```

## Security

- The credential is set with `pnpm intranet set-password --user <name>` on the Mac Studio. Only
  a salted scrypt hash is stored, in `~/Library/Application Support/AnteikuNET/credentials.json`
  at mode 600, outside every checkout. It refuses a password shorter than 12 characters, a
  placeholder, or one that contains the user name.
- The server refuses every action while that file is missing, empty, open to other users, owned
  by someone else or malformed, and logs why, never a value (AC-6). It re-reads the file when
  it changes, so a new password needs no restart, and the change signs every session out.
- A sign-in sets an `HttpOnly`, `SameSite=Strict` session cookie scoped to `/api`. Each
  action must also carry that session's CSRF token in `X-CSRF-Token`, and must come from the
  same origin when the browser says where it came from. Five failed sign-ins from one address
  within 15 minutes lock that address out for the rest of the window. Both values are compared
  in constant time.
- Plain HTTP on the home network (OQ-1): the password crosses the LAN in clear text once per
  sign-in. HTTPS is out of scope.

## Acceptance

| Criterion | Where it is proved |
|---|---|
| AC-1 a visitor cannot act | `src/__tests__/intranet/api.test.ts` "refuses a visitor who has not signed in"; `ServiceControls.test.tsx` "a visitor sees the dashboard" |
| AC-2 / AC-3 / AC-4 stop, start, restart | `control.test.ts` (launchctl argv per action), `api.test.ts` "runs a listed action", `ServiceControls.test.tsx` "stopping a service", and the end-to-end check on SwiftCheats recorded on the PR |
| AC-5 / SC-2 off-list refused, nothing run | `control.test.ts` "refuses anything off the list", `api.test.ts` "refuses an unlisted service or an unknown action" |
| AC-6 unusable credentials | `auth.test.ts` "loadCredentials refuses an unusable file", `api.test.ts` "is refused while the credentials file is unusable" |
| AC-7 logged in vs logged out | `control.test.ts` "says plainly when the owner's session cannot be reached"; recorded on the PR |
| SC-1 state within 30 s | the follow-up re-checks above; `useServiceStatus.test.tsx` "recheck" |
