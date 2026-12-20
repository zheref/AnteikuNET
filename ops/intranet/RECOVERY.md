# Recover Kazoku from an iPhone at home

Leave FileVault on. After a cold start, **unlock the disk first, then sign in to the Mac desktop**. The Studio cannot serve Kazoku while its data volume is locked. Once unlocked, the web service can show a still-valid saved calendar. Only the desktop session starts live Apple Calendar sync.

## Set up once beside the Studio

1. **Isolate the network first.** Reserve `192.168.1.81` for the Studio's Ethernet address on the router. Allow access only from the trusted home LAN. Block inbound internet, guest, IoT and VPN traffic to the Studio over IPv4 and IPv6. Check routes on the Mac too, including VPN software. Remove port forwards and automatic mappings to the Studio. Keep SSH (22), web (80/443) and screen sharing (5900) private. If you cannot verify isolation, leave remote recovery off. The normal SSH configuration is unavailable before disk unlock (see `man 7 apple_ssh_and_filevault` on the Mac).
2. In **System Settings → General → Sharing → [Remote Login](https://support.apple.com/guide/mac-help/mchlp1066/mac)** keep **Only these users** with the existing **Administrators** group. Leave full disk access for remote users off. Use your own FileVault-enabled administrator account for recovery.
3. On home Wi-Fi, configure a password-capable iPhone SSH client with the Studio's IP, port 22 and your Mac short username. Start a connection and pause at the first host key prompt. macOS may create its host keys on demand. On the Studio, check the matching public key fingerprint in Terminal. For Ed25519, run `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`. Compare the entire SHA256 fingerprint with the one on your phone before accepting the key or entering a password. If the key is missing, different or changes later, stop until you can independently verify it. Test a normal login and disconnect.
4. In **Screens 5** add the Mac manually at the same IP. Choose Mac account authentication. Under **Security**, turn on **Secure Connections** and **Enable on Local Connections** to tunnel through SSH on port 22. Skip Screens Connect and cloud relays. Prompt for credentials each time. Never enter Mac credentials in Kazoku.
5. With physical access to the Studio, follow [Edovia's SSH-only setup](https://help.edovia.com/en/screens-5/how-to/disable-remote-screen-sharing). This disables direct screen connections from other devices, including other local viewers. Before enabling screen sharing, run this once in Terminal on the Studio.

   ```sh
   sudo defaults write /Library/Preferences/com.apple.RemoteManagement.plist VNCOnlyLocalConnections -bool yes
   ```

6. Leave **Remote Management** off. In **General → Sharing → [Screen Sharing](https://support.apple.com/guide/mac-help/mh11848/mac)** choose **Only these users** and list only the owner account that runs Kazoku Calendar. Remove any groups from this screen sharing list. Leave permission requests and the separate VNC password option off. Test the SSH tunnel from the iPhone, verifying the fingerprint again if Screens prompts you. A direct connection to port 5900 from another device should fail. Confirm guest Wi-Fi cannot reach the Studio. Disable sharing if either check fails.

## After a restart

1. Join trusted home Wi-Fi. If the disk is locked, connect using the SSH client and your Mac password. [Apple supports SSH unlock](https://support.apple.com/guide/security/sec8447f5049/web) on Apple silicon with macOS 26 or later. Expect a disconnect as the disk mounts. If you get a shell, the disk is already unlocked. Disconnect.
2. Wait for the Studio to finish starting up. Connect through the saved Screens tunnel. Sign in to the desktop account that runs Kazoku Calendar. Choose **Apple menu → Lock Screen** and disconnect, leaving the account signed in.
3. Open [Kazoku](https://192.168.1.81/kazoku/) in Safari, sign in and check that **Apple Calendar** shows a recent sync. Allow a minute for the companion and a dashboard refresh. If recovery fails, sign in locally and check Calendar Full Access and the menu bar companion.

For outages, consider a UPS for the Studio and network equipment. In [System Settings → Energy](https://support.apple.com/guide/mac-help/mchlp1168/mac), choose **After power failure** under **Start up when power is connected**, or enable automatic startup after power failure if offered. Power restoration still requires FileVault unlock.
