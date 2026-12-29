# Service control

The signed-in owner can start, stop or restart a LAN service from its card. Source: ANT#9
(https://github.com/zheref/AnteikuNET/issues/9).

## Behaviour

- The dashboard stays open to everyone on the network. Only Start, Stop and Restart need a
  sign-in (OQ-2), with the dashboard's own user name and password, which are separate from
  Almighty's (OQ-3).
- Controls appear only on the seven LAN product cards in the fixed list (`CONTROLLABLE` in
  `ops/intranet/control.mts`, one launchd agent per card). Almighty, Alfred and AnteikuNET itself
  have none, and neither does an entry that is not served yet.
- Each card shows Start, Stop and Restart. Start is disabled while the service runs and Stop
  while it is stopped, and all three are disabled while an action is in flight. The card then
  says what happened ("Stopped.") and re-checks the status pill straight away, again after 4 s
  and again after 10 s, so the pill follows within the 30 s bound of ANT#1 SC-2.
- Start runs the existing build without rebuilding (OQ-5): it loads or kicks the agent that
  `lanctl` installed. Stop unloads the agent, as `lanctl down` does. Restart restarts the
  agent in place with `launchctl kickstart -k`.
- `lanctl` still owns the agents: their labels, plists and builds. Two differences from
  `lanctl restart` are deliberate. The dashboard never rewrites an agent's plist, because the
  intranet server's minimal `PATH` would end up inside it, so a plist change still needs
  `lanctl restart` or `lanctl up` in a terminal. And it does not repeat lanctl's check for
  another process on the service's port.
- `lanctl`'s auto-update agent (`com.zheref.lan.autoupdate`, every 10 minutes) runs
  `lanctl update` for the products on its list when their branch has moved, and that starts
  every service of the product. A service stopped from the dashboard can therefore come back on
  its own after a new commit lands on its branch.
- Control works only while the owner is logged in to the Mac Studio (OQ-4). The header explains
  when the owner is logged out or sign-in is unavailable. On an older server without the API,
  a notice below the cards explains that the dashboard is view-only.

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
- On the Mac Studio, port 80 redirects navigation to the
  [HTTPS dashboard](../../ops/intranet/README.md#installing-the-dashboard-as-an-app)
  and refuses sign-in requests. HTTPS sessions use a separate cookie name with the Secure
  flag. Always open the trusted HTTPS address before entering a password.

## AC-7: what was observed (2026-12-09, Mac Studio, macOS 27)

| Case | Observed | Result |
|---|---|---|
| Owner logged in, request from the owner's GUI session (`launchctl managername`: Aqua) | This server code, run as uid 501 on a spare port: `bootout`, `bootstrap` and `kickstart -k` on `gui/501/com.zheref.lan.swift-cheatsheets.web` each exited 0, and the service stopped, ran again and restarted with a new pid | works |
| Owner logged out | `gui/<uid>` does not exist: `launchctl print gui/599` (no such session) exits 112, "Could not find domain for user gui: 599". The server maps any failed read of the domain to "unavailable" with the reason, and refuses every action with 503 | page says control is unavailable and why |
| Owner logged in, request from the system LaunchDaemon (domain `system`, `UserName` = owner) | Not yet observed: the live daemon runs this code only after `sudo launchctl kickstart -k system/com.anteikunet.intranet`. If launchd refuses to read `gui/<uid>` from that context, the page says control is unavailable; if it reads but refuses an action, the action answers 502 with launchctl's own first line, and the card shows it | pending the maintainer's restart; record it here when observed |

## Acceptance

| Criterion | Where it is proved |
|---|---|
| AC-1 a visitor cannot act | `src/__tests__/intranet/api.test.ts` "refuses a visitor who has not signed in"; `ServiceControls.test.tsx` "a visitor sees the dashboard" |
| AC-2 / AC-3 / AC-4 stop, start, restart | `control.test.ts` (launchctl argv per action), `api.test.ts` "runs a listed action", `ServiceControls.test.tsx` "stopping a service", and the end-to-end check on SwiftCheats recorded on the PR |
| AC-5 / SC-2 off-list refused, nothing run | `control.test.ts` "refuses anything off the list", `api.test.ts` "refuses an unlisted service or an unknown action" |
| AC-6 unusable credentials | `auth.test.ts` "loadCredentials refuses an unusable file", `api.test.ts` "is refused while the credentials file is unusable" |
| AC-7 logged in vs logged out | `control.test.ts` "says plainly when the owner's session cannot be reached"; the record below |
| SC-1 state within 30 s | the follow-up re-checks above; `useServiceStatus.test.tsx` "recheck" |
