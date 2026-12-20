# Kazoku from the Gatsby development server

In the AnteikuNET checkout containing Kazoku, stop the old development process
with Control-C and restart after upgrading or changing the demo setting.

```sh
nen shu dev --repo . --lane gatsby
```

On home Wi-Fi, the [local dashboard](http://localhost:8000/) banner and
[local Kazoku link](http://localhost:8000/kazoku/) both take you to
[Kazoku on the Studio](https://192.168.1.81/kazoku/). Confirm the HTTPS
address before signing in. This is the installed dashboard. Account and board
changes there persist. Gatsby never proxies the private API or credentials.
Local code changes appear on the Studio after deployment.

## Optional sample data

To test unpublished UI changes without accessing the real board, explicitly
opt into the local demo when starting Gatsby.

```sh
GATSBY_KAZOKU_DEMO=1 nen shu dev --repo . --lane gatsby
```

Use the localhost port printed by Gatsby. Confirm **Demo** is visible before
experimenting. Local tabs share disposable examples until **Reset demo** or
a restart. **Admin** shows a read-only sample roster. Use fictional entries
only. Stop this process and run the first command without the flag to return
to the installed dashboard.
