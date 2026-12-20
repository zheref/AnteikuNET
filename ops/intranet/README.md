# The always-on intranet site (ANT#2)

The Mac Studio serves the built site at [https://192.168.1.81/](https://192.168.1.81/).
One launchd job runs the Node server on port 443 and redirects HTTP visits from port 80.

## Commands

Run from any checkout of this repository that carries `ops/intranet/`, with Node 22.18 or later
(the commands are TypeScript run by Node's own type stripping; the Mac Studio has Node 24):

| Step | Command |
|---|---|
| First install (AC-1) | `pnpm intranet install --source .` (agent scope: serves while the owner is logged in) |
| Serve from boot with nobody logged in (AC-2) | `pnpm intranet install --scope daemon`, then run the lines it prints once (they need `sudo`) |
| Update to a newer build (AC-4) | `pnpm intranet deploy <checkout>` (any branch or worktree; `.` for this one) |
| Deploy an already-built `public/` | `pnpm intranet deploy <checkout> --no-build` |
| Roll back | `pnpm intranet rollback` (the release before the live one) or `pnpm intranet rollback <release-id>` |
| Inspect | `pnpm intranet status` |
| Set the dashboard's sign-in for service control (ANT#9) | `pnpm intranet set-password --user <name>` (prompts twice; `--password-stdin` reads one line) |
| Remove (AC-6) | `pnpm intranet uninstall` (add `--purge` to delete the deploy directory and logs) |
| Through nen | `nen shu deploy --repo <checkout> --target mac-studio-lan --run` |
| Through Hatsu | `hatsu:kagutsuchi` |

Kagutsuchi reads `deploy.defaultTarget` from `nen/workflow.json`. The default is
`mac-studio-lan`, the private non-production destination in `nen/contract.json`.
Invoking it on a clean checkout builds that checkout and switches the shared dashboard
on HTTPS. The localhost preview stays separate. This site builds during deployment,
so there is no archive identity to verify beforehand. Check the release commit with
`pnpm intranet status` after deployment.

`deploy` builds the checkout (running `pnpm install --frozen-lockfile` first when it has no
`node_modules`), copies its `public/` into a new release and switches the site to it. It never
restarts the server and never needs a reinstall. Re-running `install` is safe (AC-5): it replaces
the one job under the label `com.anteikunet.intranet` and refreshes the server code. Run `install`
again after a change to any server module (`server.mts`, `serve.mts`, `api.mts`, `auth.mts`, `control.mts`, `household.mts`, `mirror.mts`, `kazoku.mts`), or after the Node install that launchd runs
moves (for example, an nvm upgrade), because the plist records `process.execPath` at install time.

## Installing the dashboard as an app

Open the dashboard in a regular browser window and select **Install app** in the header.
Chrome and Edge can open a native confirmation prompt. On iPhone or iPad, follow the steps
in Safari to add the app to the Home Screen. Safari on macOS Sonoma or later uses **File →
Add to Dock**. An installed app still needs the home network to load live services.

Each device must trust the LAN certificate for the address you open. The Mac Studio uses
the same IP certificate as Almighty. Use a trusted channel to obtain the public intranet
CA certificate if your device needs it. Never distribute a private key or bypass warnings.

### Using anteiku.home on the LAN

1. Reserve `192.168.1.81` for the Mac Studio in DHCP. On the DNS resolver offered
   to LAN clients, add a local A record for `anteiku.home` pointing to that IP.
   If the router cannot define local records, use a LAN resolver that can and
   advertise it via DHCP. A hosts-file entry affects only that device.
2. For HTTPS, issue a server certificate with **both** `IP:192.168.1.81` and
   `DNS:anteiku.home` in its subject alternative names. Use the existing trusted
   LAN CA and a dedicated server key and certificate for AnteikuNET to avoid
   rotating the certificate used by Almighty.
3. Point the installed job's `https.json` at that pair and refresh the runtime
   as described below. The exact name is enabled for redirects and the control
   API only when the certificate explicitly covers it. With the IP-only
   certificate, `http://anteiku.home/` can still redirect to the HTTPS IP
   once DNS resolves. Direct HTTPS to the name requires the new certificate.
4. From a client on the LAN, verify DNS and trust before installing the app.

```sh
dig +short anteiku.home A
curl -fsSI http://anteiku.home/
curl -fsSI https://anteiku.home/apple-touch-icon-180x180.png
curl -fsS https://anteiku.home/api/control
```

On iOS, verify the public CA fingerprint through a trusted channel before
installing it. Only enable full trust for a CA you control or trust to issue
certificates for other sites too. See [Apple's certificate trust instructions](https://support.apple.com/en-us/102390).
Confirm Safari opens the address with no warning and shows the coffee icon in
the Add to Home Screen sheet. The hostname and the IP are separate web origins,
so a new install at the hostname has its own preferences and login.

### Configuring the boot service

For the installed job serving `current` on port 80, place `https.json` beside `current`
in the deployment directory. Use an IPv4 address covered by the certificate and absolute
paths to PEM files outside the releases. Keep the key readable only by the owner.

```json
{
  "ip": "192.168.1.81",
  "cert": "/absolute/path/to/server.crt",
  "key": "/absolute/path/to/server.key"
}
```

The daemon reads this file at startup. When configured, it binds HTTPS on 443 first.
Port 80 redirects GET and HEAD to the fixed IP or the certificate-backed LAN name
and rejects other methods. A missing
configuration keeps the original HTTP-only behavior for other installations. Invalid
configuration or an unreadable certificate pair stops startup. Explicit `--cert` and
`--key` arguments still start a single HTTPS listener.

Refresh the runtime with `pnpm intranet install --scope daemon` when upgrading the server.
After changing the configuration or renewing the certificate, restart the daemon even if
the plist is unchanged. On this host, coordinate renewal with Almighty and restart both
services after rotating the shared files. Verify the new certificate on client devices.

```sh
sudo launchctl kickstart -k system/com.anteikunet.intranet
pnpm intranet status
curl -fsSI http://192.168.1.81/
curl -fsSI https://192.168.1.81/manifest.webmanifest
curl -fsSI https://192.168.1.81/sw.js
```

Expect 307 on the HTTP probe and 200 on both HTTPS requests. Static deployments and
rollbacks preserve the TLS configuration and require no restart.

The worker serves a retry page if a navigation to the dashboard fails. Only that page and
its icon are cached. Bump the cache version in `static/sw.js` when changing either asset.

## Where things live

| Path | What |
|---|---|
| `~/Library/Application Support/AnteikuNET/current` | symlink to the live release; the server's root |
| `~/Library/Application Support/AnteikuNET/releases/<UTC time>-<commit>/` | one copy of a build per deploy, the last 5 kept (`--keep <n>`) |
| `~/Library/Application Support/AnteikuNET/releases/<id>.json` | where that build came from (never served) |
| `~/Library/Application Support/AnteikuNET/runtime/` | the server code launchd runs, copied out of the checkout |
| `~/Library/Application Support/AnteikuNET/https.json` | optional LAN IP and paths to the TLS certificate and key |
| `~/Library/Application Support/AnteikuNET/credentials.json` | the dashboard's sign-in for service control: a salted scrypt hash, mode 600 (ANT#9) |
| `~/Library/LaunchAgents/com.anteikunet.intranet.plist` | the job (agent scope) |
| `~/Library/Logs/AnteikuNET/server.{out,err}.log` | start-up lines and errors (no per-request log) |

No worktree is load-bearing: deleting or switching any checkout leaves the live site alone.

## Why updates never serve a half-written build (AC-4, SC-2)

A deploy copies the build into `releases/.incoming-<id>`, renames it to `releases/<id>`, then
renames a fresh symlink over `current`; `rename(2)` replaces it in one step. The server resolves
`current` once per request, so each request reads either the old release or the new one, and the
switch needs no restart, so the site is never down during an update.

`pnpm intranet rollback [<release-id>]` makes the same switch back to an earlier release. Use it
rather than a hand-typed `ln`/`mv`: macOS's `mv` follows a target symlink to a directory, so
`mv -f current.tmp current` would move the new link into the live release instead of replacing it.

Content-hashed bundles and `/static/` files that miss in the live release are served from the
other kept releases, newest first, so a page loaded just before a deploy can still load its
bundles. Each deploy keeps at least the previous release on disk (`--keep`, minimum 2).

## Ports 80 and 443 without root (AS-2, confirmed)

macOS 10.14 and later let a non-root process bind ports below 1024 on all interfaces. On the
Mac Studio (macOS 27.0), a Node process running as the owner (uid 501) bound ports 80 and 443 and
answered on the LAN address, so the server never runs as root, in either scope below.

## Scopes: agent (default) and daemon

launchd keeps the job alive in both scopes (`KeepAlive`, `RunAtLoad`). `ThrottleInterval` is 2s,
so a crashed server is back within the 10 s that AC-3 allows.

- **agent** (`--scope agent`, the default): a LaunchAgent in `gui/<uid>`. It needs no elevation,
  and it starts when the owner logs in and stops when they log out.
- **daemon** (`--scope daemon`): a LaunchDaemon in the `system` domain that still runs as the
  owner (`UserName`), so it starts at boot with nobody logged in (AC-2). `install --scope daemon`
  never elevates. It stages the plist under `launchd/` in the deploy directory and prints the exact
  lines to run, including removing the agent so the two never compete for port 80. `uninstall
  --scope daemon` prints the matching removal lines.

With FileVault on, a cold boot waits at the unlock screen until someone enters a password, and
no job of either scope runs before that. A restart through `sudo fdesetup authrestart` or an
unattended macOS update unlocks the disk without a login, and then only the daemon serves.

## Service control (ANT#9)

The server also answers a small JSON API under `/api/` that starts, stops and restarts the LAN
services on a fixed list, for the signed-in owner only. `docs/Features/ServiceControl.md` has the
behaviour and the security model. Three things matter for running it:

- **Set a sign-in first.** Until `pnpm intranet set-password --user <name>` has written
  `credentials.json`, every control action is refused and the page says why. The server reads
  the file on each request when it changes, so no restart is needed.
- **New server code needs a restart of the job.** The daemon runs the copy in `runtime/`. After
  `install --scope daemon` refreshes that copy, it prints only
  `sudo launchctl kickstart -k system/com.anteikunet.intranet` when the installed plist is
  already the right one, rather than the full reinstall.
- **Control works only while the owner is logged in.** The services are per-user launchd agents
  in `gui/<uid>`, which exists only during the owner's login session. The page says so when it
  cannot reach that session. There is no helper daemon (ANT#9 OQ-4).

## Firewall

If the macOS application firewall is enabled, allow incoming connections on ports 80 and 443
for the Node binary named first in the plist's `ProgramArguments`
(System Settings > Network > Firewall > Options).

## Tests

The tests live in `src/__tests__/intranet/`, inside the tree `tsconfig.json`'s `include` and Jest
already cover, so this change edits only the top of `tsconfig.json` (`files` and
`allowImportingTsExtensions`) and stays clear of the lines ANT#1 changes. `.mts` files use
`jest-preprocess-mts.cjs`, which leaves coverage instrumentation to Jest because babel-jest skips
that extension.

## Kazoku · home network only

Open **Kazoku** from the LAN dashboard or go to `https://192.168.1.81/kazoku/`.
The installed Studio job with a valid `https.json` for that address listens on
`0.0.0.0`. macOS rejected binding just the Studio address on port 443 as the
unprivileged owner. Both listeners drop connections unless the destination is
192.168.1.81 and the peer is on the home subnet. The port 80 redirect also
answers the local loopback status probe. HTTPS repeats the checks per request.
Keep the installed job's default host setting.
Other installations, development servers and HTTP previews cannot load household data.

### Set up on the Studio

1. Reserve the Studio address on the home router. Keep guest Wi-Fi and IoT on
   separate, isolated subnets. Block WAN and guest access to the Studio at the router,
   including IPv6. Disable port forwarding, UPnP port mappings, reverse proxies
   and tunnels to the service. Keep the existing trusted LAN certificate.
2. Build and deploy the site with `pnpm intranet deploy .`. Refresh the runtime
   with `pnpm intranet install --scope daemon` and run the printed owner commands.
   Both parts are required. Static rollback alone does not roll back the API.
3. On a trusted home device, sign in to **Service controls** and open
   **Kazoku** in the same browser at the same address. Your **Home owner**
   profile is already signed in. You need only the AnteikuNET owner password.
   You can also enter your owner credentials in **Member** for board access alone,
   or in **Admin** to open both the board and account management. Neither
   Kazoku form signs you in to Service controls. A family login opens only the board.

   If you previously made a family account for yourself, open **Admin → Link
   existing profile**, select your active profile and enter its old family password.
   **Link profile permanently** keeps the profile name, history and assignments,
   combines them with your owner activity and retires the old password and sessions.
   From then on, use your original AnteikuNET owner username and password.

   **Close** or **Lock & close** ends the Admin session, which lasts at most
   ten minutes. The board stays signed in. On shared devices choose **Sign out of
   Kazoku & Services** at the top of Kazoku to end both sessions, or **Sign out**
   if you signed in directly to Kazoku.
4. In **Kazoku → Admin**, choose **+ Add member**. Give each person a unique
   name and a separate password of at least 12 characters that excludes their
   name. Confirm it, then choose **Save account**. The owner profile is protected.

   **Rename** keeps the password and entries. **Disable** suspends access while
   keeping the member’s data. **Reset password** and **Restore** require a new
   password. These changes end existing member sessions. Restore only for the
   same person because the account retains access to its private entries.
   **Delete account** requires typing the exact name. **Delete permanently**
   removes the member and all entries they created, leaving tasks assigned to
   them by others unassigned. To preserve their data, use **Disable**.
   For local recovery the Studio operator can still run
   `pnpm intranet set-member --user Luz` or `pnpm intranet disable-member --user Luz`.
5. Verify a trusted phone can sign in over HTTPS. Check that guest Wi-Fi and
   cellular with Wi-Fi off cannot reach the site. Verify a signed-out browser
   shows only entries explicitly shared with the home network and aggregate counts.

The HTTPS server accepts direct IPv4 peers on 192.168.1.0/24 only, excluding the
network, .1 gateway and broadcast addresses. It requires the exact Studio host
or certificate-backed anteiku.home. Forwarding headers are rejected. Devices
sharing this subnet cannot be distinguished by Wi-Fi name. Verify router isolation
before posting LAN-visible information. A visitor needs no account to see these posts.

### Household behavior

- Events default to private. Busy time shows signed-in family the member and interval.
  Family events include titles. Only the home network setting includes visitors.
- Notices default to family, with optional automatic expiry. Tasks are family-only.
  Claim an open task or assign one when creating it. An assignee or the author can
  complete it. Repeating tasks advance one day or week from the previous due date.
  Only the creator may edit or remove an entry. All times follow the Studio clock.
- The board refreshes every 30 seconds while visible. Sign out on shared devices.
  Sessions expire after 12 hours or a restart. A household login grants no
  service control or account management privileges.
- Under **Tasks**, add an item to **Shopping list** with the + button. Anyone
  signed in can check it off or reopen it under **Purchased**. Only the person
  who added it can remove it.
- The LAN banner polls for totals every 30 seconds while visible. It counts open
  tasks, unexpired notices and ongoing or upcoming shared events, including the
  Apple mirror. Private and busy-only entries and groceries are excluded.
- Data and salted password hashes live in
  `~/Library/Application Support/AnteikuNET/kazoku/family.sqlite` (0600 inside 0700).
  Keep the directory outside releases, Git, sync folders and the web root.
  The Mac operator can read the database. Privacy settings govern the API.
  No external calendar or cloud service is contacted by Kazoku. Back up the
  database locally with SQLite backup before removal. **Uninstall --purge deletes it.**

### Mirror Apple calendars

Update the site and installed API together as described in **Set up on the
Studio**. Build the menu bar app locally on macOS 14 or newer with
`sh ops/calendar/build.sh`. Quit any previous version. In Finder, copy
**Reports/Kazoku Calendar.app** to Applications and open it under the same
Mac account as the dashboard. The app uses a local ad hoc signature. macOS
may ask for permission again after a rebuild.

1. On the Studio, grant **Full Access** to Calendars when prompted. You can
   also allow it in **System Settings → Privacy & Security → Calendars**.
   The companion only reads events. Keep it running while logged in.
2. On your phone, connect to home Wi-Fi and open
   `https://192.168.1.81/kazoku/` with the trusted LAN certificate. Sign in
   using your AnteikuNET owner credentials. An existing **Service controls**
   session at the same address also works. Only the owner can open **Choose
   calendars** in the events panel. The list comes from the Studio and shows
   each account and calendar name. The phone needs no Apple login or calendar
   permission.
3. Check one or more calendars and tap **Share selected**. This replaces the
   saved selection, including any unavailable calendars. Signed-in family
   can see every event title and time on those calendars for the next 90 days,
   **including private appointments**. Visitors see only the aggregate count.
   The snapshot excludes calendar names and identifiers, notes, locations,
   invitees and links. Edit mirrored events in Apple Calendar. Events created
   in Kazoku stay local.
4. Reopen **Choose calendars** to review the saved selection or change it.
   If the list changed elsewhere, tap **Reload calendars** and check the
   selection again. **Cancel** leaves sharing unchanged. **Stop sharing →
   Confirm stop** clears the selection and local snapshot without changing
   Apple Calendar. Sign out on shared devices.

The owner picker talks to the running companion over a private local
`calendar.sock` beside the database. The companion trusts processes running
under the Studio owner’s macOS account. Those processes can list calendar
and account names and change sharing directly through the socket.

If the picker is unavailable, check that **☕ Kazoku** is running on the
Studio, allow calendar access, close any native picker and retry. The
Studio's per-user LaunchAgent starts the companion at login and restarts
it after unexpected exits. Avoid adding a duplicate Login Item. Starting
it directly or at login resumes sharing saved calendars. **☕ Kazoku → Quit**
removes the snapshot and remembers the selection. **Stop sharing** also
forgets the selection. Use it before logging out to withdraw shared events.

On the Studio itself, open the native picker from **☕ Kazoku → Choose
calendars…**. You can also expand **Mac Studio setup** in the dashboard
picker and select **Open app on this Mac Studio only**. The link
(`anteikunet-kazoku://choose-calendars`) carries no settings and opens on
the device you use. If the link starts the app, sharing stays paused until
you explicitly share a selection. Saved calendars start checked, including
any chosen in version 1.0. Use **Share** to replace the selection or
**Cancel** to leave sharing unchanged. The menu also shows sync status
and offers **Sync now** while sharing.

The companion combines events in start-time order, keeping separate events
even if their titles and times match. If some calendars become unavailable,
the menu shows how many remain available and only those sync. If none are
available, the app clears the snapshot. Saved calendars resume syncing when
they return unless you changed the selection or stopped sharing.

The companion reads the next 90 days on change, on wake and every minute.
Version 1.3 publishes a private `calendar.json` beside the database and then
a matching `calendar-share.json` timestamp. Upgrade the companion with the
API. The API ignores unpaired snapshots (including older versions), mismatched
timestamps, snapshots larger than 2 MB or over 5,000 events, and files
accessible by other users. Exclude both files from backups.

#### Offline calendar

After logout, a restart or a crash, Kazoku can keep showing the last
successful copy once FileVault is unlocked and the site is running.
After five minutes, signed-in family see a warning with the last sync time.
At the time limit the API hides mirrored events and excludes them from
visitor counts. The limit controls visibility. Files can remain on disk
until the next successful replacement or cleanup.

As the owner, open **Admin → Offline calendar → Show events after last sync
for**, choose **5 minutes** (no extra offline window) or **1, 6, 12, 24 or
48 hours**, then **Save time limit**. The default is **24 hours** from the
last sync. Increasing the limit does not revive an expired copy. This setting
works even while the picker is offline.

To resume updates after a restart, sign in to the Studio account. See
[iPhone recovery](RECOVERY.md). The companion removes the copy when it
detects lost Calendar access. While offline it cannot detect revocations
or calendar changes. Open boards refresh every 30 seconds. Previously viewed
details cannot be recalled. Changes from other devices depend on when Apple
Calendar receives them on the Studio.
