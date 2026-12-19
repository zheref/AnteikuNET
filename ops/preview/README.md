# Kazoku in the local Gatsby preview

Open the AnteikuNET checkout containing the Kazoku changes in Cursor or Grok
Build. Stop any existing Gatsby development process in its terminal with
Control-C and restart after upgrading. Gatsby registers the preview API at
startup. From the checkout root run

```sh
nen shu dev --repo . --lane gatsby
```

Open [AnteikuNET](http://localhost:8000/) or [Kazoku](http://localhost:8000/kazoku/).
Use the port Gatsby prints if 8000 is occupied. Look for **Demo** before
experimenting. The board opens with sample entries. Try checking off an item or
adding a notice. **Admin** previews a read-only example roster without sign-in.

This preview accepts requests on loopback only. Local tabs share the same
disposable examples until you select **Reset demo** or restart Gatsby. Use
fictional entries only. The preview never reads the Studio database, service
credentials or Apple Calendar. Running this command leaves the installed LAN
dashboard unchanged.

Use [Kazoku on home Wi-Fi](https://192.168.1.81/kazoku/) for real accounts,
the calendar mirror and persistent changes.
