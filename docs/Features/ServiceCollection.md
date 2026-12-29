# Service collection

The home page lists the home network's services as glass cards and shows whether each one
answers. All of them run on the Mac Studio except Alfred, which runs on another machine. Source: ANT#1
(https://github.com/zheref/AnteikuNET/issues/1).

## Behaviour

- Each entry in `src/data/services.json` becomes one card: icon, name, address and a short
  description. Selecting anywhere on the card opens the service.
- An address may use the `{host}` token. The browser replaces it with the host the page was
  opened on, so the list keeps working if the Mac Studio's LAN address changes. Until that
  happens (server HTML, or no JavaScript) the card shows no link and the token is never shown.
- A service that binds only one interface uses a literal address instead of `{host}` (Almighty is linked at `192.168.1.81`).
  So does a service on another machine (Alfred is linked at `192.168.1.84`). If that machine's
  address changes, its entry must be edited.
- An entry may add `health`, an http(s) URL that only the status check uses, in place of the
  address. It is for a service whose pages refuse requests from other sites, which would
  otherwise always look down. It may use `{host}`, but not credentials or whitespace. The card
  never links or shows it, and the WAN view ignores it and checks the `wan` address.
- Alfred's card has no service controls, because launchd on the Mac Studio does not run it. Its
  status is "Down" on a device that does not trust Alfred's certificate, even while it runs.
- Every card states its port in words ("Port 4778"), read from the address (80/443 when it names
  none) or from the entry's own `port` when it has no address; an entry with neither shows
  "No web port". A stated `port` must match the address.
- An entry with `"active": false` is a catalog product not served on the intranet yet: it is
  listed with a "Not served yet" pill, never linked and never status-checked, may leave out its
  address, and is left out of the up count. The summary then reads, for example,
  "9 of 9 services up · 1 not served yet".
- The café header shows the visitor’s local date and a live summary of all active services.
  Search by name, description, address or port. The group filters and grid/list switch only
  change the visible cards. All active services keep checking in the background.
- **Install app** opens the browser install prompt when available. Safari shows instructions
  for adding the dashboard to the Dock or Home Screen. The button disappears in the installed
  app. The offline screen offers a retry without displaying outdated service status.
- On HTTPS the dashboard links to its own secure origin. The browser checks other HTTPS
  services directly. To avoid mixed content, it asks the Mac Studio to check the seven local
  HTTP apps by ID. Each check sends a HEAD request to the fixed loopback port in
  `ops/intranet/api.mts`. The actual card links continue to open the services themselves.
- All products includes both platforms. Web includes the dashboard and browser apps.
  Native includes GymKai (Expo Go), Ztyle (Expo Go) and AnteikuTV, even while the TV app is inactive.
  The shared grid keeps groups in data order with screen reader headings for each group.
  The group buttons are generated from the catalog. The illustration and icons ship locally.
- Any HTTP answer counts as up, including an error status such as 401 (Almighty asks
  for sign-in); only a network error or a timeout is down.
- Every card starts as "Checking" and becomes "Up" or "Down". The browser re-checks every
  20 seconds, and gives each request up to 8 seconds, so a change shows within 30 seconds.
  A hidden tab skips its checks and re-checks when it is shown again.
- A malformed entry (a missing field, an address or `health` that is not a valid http(s) URL, a port out of
  range or disagreeing with its address) fails the build.
- With reduced motion, movement becomes a short fade. With reduced transparency or more
  contrast, the glass becomes opaque and the text keeps its contrast.

```mermaid
flowchart LR
  data[services.json] -->|parseServices at build| page[Home page]
  page --> wrapper[ServiceCollection]
  wrapper -->|resolve host| hrefs[Links]
  wrapper -->|every 20 s| check[Direct fetch or same-origin status check]
  check -->|answers / network error or 8 s timeout| status[Up / Down]
  hrefs --> view[ServiceCollectionView]
  status --> view
```

## Acceptance

- AC-1: Given the collection data file lists services, When a visitor opens the home page, Then
  each service appears as a card with its name, icon, address and a short description, and
  selecting the card opens that service.
- AC-2: Given a listed service is reachable from the visitor's browser, When the home page has
  loaded, Then its card shows an "up" status, and an unreachable service shows a "down" status.
- AC-3: Given a service changes reachability while the page stays open, When the next status
  check runs, Then its card's status updates without a page reload.
- AC-4: Given the visitor's system asks for reduced motion, When the page animates, Then
  non-essential motion is removed or replaced with a fade.
- AC-5: Given the visitor's system asks for reduced transparency or higher contrast, When the
  page renders, Then the glass surfaces become opaque and text keeps readable contrast.
- AC-6: Given a new entry is added to the data file, When the site is rebuilt, Then the new card
  appears with no code change.

## Success criteria

- SC-1: Every card's text meets WCAG 2.2 AA contrast (4.5:1 for body text) over its glass surface.
- SC-2: Each card's status reflects reachability within 30 seconds of a change while the page is open.
- SC-3: The production build stays under 300 KB of JavaScript and CSS transferred for the home page.
