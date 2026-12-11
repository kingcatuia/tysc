# Take Your Stream Chat: Bedrock Edition

**Original Mod Author: ijustseen**
**Bedrock Port Developer: King Cat Uia**

Show the live chat of your stream - **Twitch, YouTube, Kick and TikTok** - inside Minecraft Bedrock Edition, as floating 3D comments and/or a chat HUD.
This is an unofficial community port of the Java mod *Take Your Stream Chat* (NeoForge, version 2.1.1) by ijustseen, together with **Take Your Stream Chat Bridge**: a small app that fetches the chat and hands it to the game.

**Tiếng Việt: [README_VI.md](README_VI.md)** - repository: <https://github.com/kingcatuia/tysc>

> ### Honest status - read this first
> * The Minecraft add-on **has not been tested in real Minecraft**. It was checked only against a *simulation* of the Script API (68 automated tests) and a type check against the real API typings.
> * The Bridge was tested offline (93 automated tests). As an **Android app (APK)** it was installed and driven on Android **emulators** with a **simulated** Minecraft client - **not** on a **physical** phone, **not** with real Minecraft, and **not** against live YouTube / Kick / TikTok chat. For Twitch only the connection to the chat server was tried; no real chat message was received.
> * Details, what was and was not checked, and the feature table: [Verification and honest status](#verification-and-honest-status) and [Feature parity](#feature-parity-with-the-java-mod).

## Contents

1. [What is this?](#what-is-this)
2. [Downloads](#downloads)
3. [Which Bridge should I use?](#which-bridge-should-i-use)
4. [Quick start - Android phone (APK)](#quick-start---android-phone-apk)
5. [Quick start - Windows, macOS, Linux](#quick-start---windows-macos-linux)
6. [Termux (fallback on Android)](#termux-fallback-on-android)
7. [Connect Minecraft to the Bridge](#connect-minecraft-to-the-bridge)
8. [The Minecraft add-on](#the-minecraft-add-on)
9. [Configuring the Bridge](#configuring-the-bridge)
10. [Using it in game](#using-it-in-game)
11. [Feature parity with the Java mod](#feature-parity-with-the-java-mod)
12. [Verification and honest status](#verification-and-honest-status)
13. [Known limitations](#known-limitations)
14. [Troubleshooting](#troubleshooting)
15. [Build and test from source](#build-and-test-from-source)
16. [Privacy and safety](#privacy-and-safety)
17. [Credits and licences](#credits-and-licences)

---

## What is this?

| Part | What it is | Where you get it |
|---|---|---|
| **Take Your Stream Chat: Bedrock Edition** (the *add-on*) | A Behavior Pack + Resource Pack that use the Script API: floating 3D comments, chat HUD, touch menus, filters, history, sound. | **Not on GitHub Releases.** Get it from the channel where King Cat Uia shares it ([details](#the-minecraft-add-on)). |
| **Take Your Stream Chat Bridge** (the *Bridge*) | An app that connects to Twitch / YouTube / Kick / TikTok, filters and rate-limits the chat and sends it to Minecraft. It has a web **Dashboard** (platform settings, start / stop, live chat preview with emote images, test message, log; Vietnamese and English). | **This repository's [Releases](https://github.com/kingcatuia/tysc/releases/latest)**: an Android app (APK) or a ZIP for PC / Termux. |

**Why a Bridge?** Minecraft add-ons are not allowed to open network connections, so an add-on can never read Twitch or YouTube by itself. Minecraft can however connect to a WebSocket server with the `/connect` command. The Bridge *is* that server:

```
 Twitch  ─┐
 YouTube ─┤                        /connect ws://<ip>:19131             ┌──────────────────────────┐
 Kick    ─┼─►  Bridge  ───────────────────────────────────────────────► │ Minecraft Bedrock        │
 TikTok  ─┘   (Android app,        sends "scriptevent tysc:msg {...}"   │  + the add-on (3D chat)  │
              PC or Termux)                                              └──────────────────────────┘
              Dashboard: http://127.0.0.1:8787
```

The Bridge only **reads** public chat (no login, no account, no API key). TikTok gifts and follows are separate switches and are **off by default**.

---

## Downloads

| What | File | Direct link |
|---|---|---|
| **Bridge for Android** (recommended on phones and tablets) | `TakeYourStreamChatBridge.apk` | <https://github.com/kingcatuia/tysc/releases/latest/download/TakeYourStreamChatBridge.apk> |
| **Bridge for Windows / macOS / Linux / Termux** (needs Node.js 18 or newer) | `TakeYourStreamChatBridge.zip` | <https://github.com/kingcatuia/tysc/releases/latest/download/TakeYourStreamChatBridge.zip> |
| Checksums of both files | `SHA256SUMS.txt` | <https://github.com/kingcatuia/tysc/releases/latest/download/SHA256SUMS.txt> |
| All versions and release notes | | <https://github.com/kingcatuia/tysc/releases> |
| **Minecraft add-on** | `.mcaddon` | **Not hosted on GitHub Releases or GitHub Actions.** Ask for it where King Cat Uia shares it. |

File names carry no version number: the newest release is always behind the `latest` links above.

**Check your download** (optional but recommended): compare the SHA-256 of the file with `SHA256SUMS.txt` - Linux / macOS: `sha256sum -c SHA256SUMS.txt`; Windows: `certutil -hashfile TakeYourStreamChatBridge.zip SHA256`.

**About the APK signature.** The APK is signed with a *public development key* that is stored in this repository (certificate SHA-256 `CC:FE:47:CE:60:BF:E8:8B:F6:A9:1C:4E:B1:A6:28:29:3C:1C:43:13:DD:42:2E:92:82:96:5B:25:76:7E:9B:B5`). It makes later versions install over earlier ones, but it is **not a secret**, so the signature alone does not prove who built a file: download only from the Releases page of this repository. The release notes always state which certificate signed the APK. Android / Google Play Protect may warn about an "unknown developer" - that is normal for any app installed outside Google Play. Details: [android/README.md](https://github.com/kingcatuia/tysc/blob/main/android/README.md).

---

## Which Bridge should I use?

| Your situation | Use |
|---|---|
| Minecraft runs on an **Android phone or tablet** (and you want the simplest setup) | **The APK** - no Termux, no terminal, no Node.js to install |
| Minecraft runs on **Windows**, or you prefer a PC | **The ZIP** + Node.js 18+ |
| Minecraft is on a phone but the Bridge runs on a **PC in the same Wi-Fi** | The ZIP on the PC, then `/connect ws://<PC address>:19131` |
| The APK does not work on your phone | **Termux** (the fallback below - it is kept and supported) |

---

## Quick start - Android phone (APK)

**Needs:** Android 7.0 or newer, an ARM phone (64-bit or 32-bit), roughly 100 MB of free storage. The app contains its own Node.js: **no Termux, no terminal commands, no Node.js install.**

1. **Download** `TakeYourStreamChatBridge.apk` on the phone (link above).
2. **Install** it: open the file; if Android asks, allow your browser / file manager to *install unknown apps*, then **Install**. If Play Protect warns about an unknown developer, choose *Install anyway* (see [About the APK signature](#downloads)).
3. **Open** *Take Your Stream Chat Bridge*. On Android 13+ allow notifications (the Bridge runs as a *foreground service* with a notification so Android does not stop it).
4. Tap **Start Bridge** (*Khởi động Bridge*). After a few seconds the status says **Running** and shows the two ports: WebSocket **19131** (for Minecraft) and Dashboard **8787**.
5. Tap **Open Dashboard** and set up your platforms ([Configuring the Bridge](#configuring-the-bridge)): enter your channel, switch the platform on, press **Connect**. Use the test message box to check the chain without a live stream.
6. **Connect Minecraft:** the *Connect Minecraft* card shows `/connect ws://127.0.0.1:19131` - tap **Copy**, open your world and paste it into the chat ([details and requirements](#connect-minecraft-to-the-bridge)).
7. **Stop** when you are done: open the app and tap **Stop Bridge**.

**What the app screens do**

| Screen | Contents |
|---|---|
| Main | Start / Stop, status, the `/connect` commands with copy buttons, a summary of the platforms with **Connect all / Disconnect all**, **Open Dashboard** (inside the app) and **Open in browser**, battery settings, a console log, version, credits and **Open-source licences** |
| Settings | Language (Vietnamese / English), WebSocket port (default 19131), Dashboard port (default 8787), LAN access to the Dashboard with an access token, *keep CPU and Wi-Fi awake* (on by default), the configuration file (**Export / Import / Reset**). Changes apply the next time you start the Bridge; stop it before importing or resetting the configuration. |
| Dashboard | The Bridge's web Dashboard in a WebView: platforms, start / stop, live chat preview with emote images, test message, log |

**Good to know**

* Your channels and platform options are saved in the app's private storage (the configuration file) and survive a restart. In the app, *Connect the enabled platforms automatically when the Bridge starts* is switched on from the first start (change it in the Dashboard settings), so enabled platforms with a channel connect by themselves each time you press **Start Bridge**. **Export** the configuration before you uninstall the app.
* If the phone stops the Bridge when the screen is off, tap **Battery settings** and allow unrestricted battery use for this app. If Android ends the Bridge's process, it restarts itself (at most 3 times in 2 minutes, then it tells you and stops - see the console log).
* Minecraft and the Bridge on the same low-end phone compete for memory. The Bridge needs only a few dozen MB; close other apps if Android keeps stopping it.
* To update, install the newer APK over the old one (same signing key). Settings are kept.
* If the app says the embedded Node.js could not be loaded on your device, use [Termux](#termux-fallback-on-android) instead.

---

## Quick start - Windows, macOS, Linux

**Needs:** [Node.js](https://nodejs.org) **18 or newer** (the LTS version is fine). Node.js is **not** bundled in the ZIP; the one dependency (`ws`) is.

1. Download `TakeYourStreamChatBridge.zip` (link above) and extract it anywhere.
2. Start it:
   * **Windows:** double-click `start.bat`.
   * **Linux / macOS:** run `./start.sh` in a terminal (`chmod +x start.sh` once if needed).
3. The launcher checks Node.js, starts the Bridge, prints the addresses and opens the Dashboard (<http://127.0.0.1:8787>) in your browser.
4. In the Dashboard enter your channels, switch the platforms on, press **Connect** ([Configuring the Bridge](#configuring-the-bridge)).
5. In Minecraft: `/connect ws://127.0.0.1:19131` ([details](#connect-minecraft-to-the-bridge)).
6. Stop with `Ctrl+C` in the window (or close it).

On the PC the platforms do **not** connect by themselves until you press Connect (or switch on *Connect the enabled platforms automatically when the Bridge starts* in the Dashboard settings).

---

## Termux (fallback on Android)

Use this if the APK cannot run on your phone. It is the same Bridge, started from a terminal.

1. Install **Termux** (from F-Droid or its GitHub releases) and open it.
2. Install Node.js and unzip: `pkg update && pkg install nodejs-lts unzip`
3. Make the ZIP reachable (run once, then allow storage access): `termux-setup-storage`
4. Unpack it and start:
   ```sh
   cd ~
   unzip ~/storage/downloads/TakeYourStreamChatBridge.zip
   cd TakeYourStreamChatBridge
   sh start-termux.sh
   ```
   (`start-termux.sh` checks for Node.js 18+, keeps the phone awake if the *Termux:API* app is installed and starts the Bridge with `--open`.)
5. Open <http://127.0.0.1:8787> in the phone's browser and continue as in the quick start. Minecraft: `/connect ws://127.0.0.1:19131`.

The Termux method is unchanged by the APK work and stays supported.

---

## Connect Minecraft to the Bridge

Requirements of Minecraft's `/connect` command (it is a Bedrock feature, not something of this project):

* The world must allow commands: **cheats on / operator permission**.
* In Minecraft's settings, **Require Encrypted Websockets must be OFF** (the Bridge uses plain `ws://`).
* The command cannot be run from a command block.

| Minecraft runs ... | Command |
|---|---|
| on the same device as the Bridge | `/connect ws://127.0.0.1:19131` |
| on another device in the same Wi-Fi / network | `/connect ws://<address of the Bridge device>:19131` - the app (*Copy LAN command*) and the Bridge console / Dashboard show the address |

* The connection lasts for one world session: after you leave the world, run `/connect` again. `/closewebsocket` disconnects.
* The Bridge's WebSocket port accepts devices of your local network and has **no password**: use it on a network you trust. (The *Dashboard* is different: it is limited to the device itself unless you switch on LAN access, and then it needs the access token.)
* On Windows, if `127.0.0.1` does not work, try the PC's LAN address that the Bridge prints. *(Not verified.)*
* **Not supported:** Bedrock Dedicated Server. Realms, iOS and consoles have **not been verified**.

When the connection is up, the Bridge console / app shows *Minecraft: connected*, and in game `/tysc:status` shows the link state.

---

## The Minecraft add-on

**Take Your Stream Chat: Bedrock Edition** is a Behavior Pack + Resource Pack (Script API). It needs **Minecraft Bedrock 1.21.110 or newer** (the add-on declares `@minecraft/server` 2.1.0 and `@minecraft/server-ui` 2.0.0, which first shipped with that version - taken from the API release notes, **not** observed in the game).

**Where to get it.** The add-on (`.mcaddon`) is **not distributed through GitHub Releases or GitHub Actions** and is not in this repository. Get it from the channel where **King Cat Uia** shares it.

**Install.** Open the `.mcaddon` file with Minecraft (it imports both packs). In your world's settings activate **both** the Behavior Pack and the Resource Pack named *Take Your Stream Chat*. The add-on uses only stable script modules, so no *Beta APIs* experiment should be needed *(not verified in the game)*. Then join the world, run `/connect` as above and `/tysc:menu`.

**First start.** The first time you open the menu you pick the language (Vietnamese / English); the choice is per player and can be changed any time (`/tysc:lang vi` or `/tysc:lang en`, or the menu).

---

## Configuring the Bridge

### In the Dashboard

* **Platforms** - one card each for Twitch, YouTube, Kick and TikTok: an on / off switch, the channel box, **Connect / Disconnect** and the state (*not connected, connecting, connected, offline, error*). **Start all / Stop all** act on every enabled platform.
* **Channel input** (links and `@` are cleaned up for you):

  | Platform | You can type |
  |---|---|
  | Twitch | `name`, `#name`, `@name` or `twitch.tv/name` |
  | YouTube | `@handle`, a channel link or id, a watch / live / `youtu.be` link, or the 11-character video id (the stream must be live) |
  | Kick | `name` or `kick.com/name` (if Kick's protection blocks the lookup, the card offers a *chatroom id* box) |
  | TikTok | `@name` or `tiktok.com/@name` (the user must be live) |

* **TikTok** has two extra switches - **gifts** and **follows** - both **off by default**.
* **Test message** - sends a test comment through the whole chain (Dashboard -> Bridge -> Minecraft), so you can check everything without a live stream.
* **Live chat preview** with real emote images (Twitch, 7TV, Kick, TikTok emotes, YouTube emoji), **log**, language buttons.
* **Settings** - connect the enabled platforms automatically at start, let the add-on control the Bridge (scoreboard channel, *experimental*), maximum message length (default 200 characters), rate limit (default 6 messages per second).

By default **Twitch is switched on with an empty channel** and the other platforms are off; the Bridge never joins anybody's channel by itself.

### Configuration file

Platform settings are stored in `tysc-bridge.config.json` (PC / Termux: next to where you start the Bridge, or the file given with `--config`; Android app: private storage - use **Export / Import** in Settings). It is plain JSON with the keys `lang`, `minecraft` (`port`, `host`, `maxChars`, `maxPerSecond`, `controlPoll`), `web` (`port`, `lan`, `token`), `autostart` and `platforms` (`twitch`, `youtube`, `kick`, `tiktok`; each with `enabled`, `channel`; Kick `chatroomId`; TikTok `gifts`, `follows`). Invalid values are replaced by defaults.

### Command-line options (PC and Termux)

`node src/index.js [options]` - the launchers pass your options on, e.g. `start.sh --lan --token mysecret`.

| Option | Meaning |
|---|---|
| `--port <n>` | WebSocket port for `/connect` (default **19131**) |
| `--web-port <n>` | Dashboard port (default **8787**) |
| `--lan` | Let other devices open the Dashboard (**needs an access token**) |
| `--token <text>` | Access token for `--lan` (generated if empty) |
| `--config <file>` | Configuration file (default `./tysc-bridge.config.json`) |
| `--lang vi\|en` | Language of the console and of the Bridge's replies in game |
| `--no-autostart` | Do not connect the platforms automatically at start |
| `--open` | Open the Dashboard in the browser once the Bridge runs (the launchers pass it) |
| `--demo` | Send clearly labelled demo messages (to test the connection without a stream) |
| `--verbose` | Also log chat content and protocol details |
| `--version`, `--help` | Version / help |

### LAN access and the token

The Dashboard is bound to `127.0.0.1` (this device only). With `--lan` - or the **LAN** switch in the app's Settings - other devices can open it at `http://<device address>:8787/?token=<token>`; a token is always required then. In the app you can also set a token without LAN: it keeps other apps on the same phone out of the Dashboard.

---

## Using it in game

Open the menu with `/tysc:menu` (or use the **Stream Remote** item: `/tysc:remote`). Everything works with touch forms. The main menu has: **Chat status**, **Platform settings**, **Display**, **Filters**, **History**, **Language** and **About / Credits**. Together they let you:

* see the link and per-platform state, connect / disconnect all platforms, send a test message, clear the comments;
* enable or disable each platform, set its channel and (TikTok) the gifts and follows switches;
* choose 3D comments, HUD or both; placement (in front of you or around you), lifetime, fall time, maximum number of comments, spawn chance, line width and number of lines, and a performance preset for low-end devices;
* filter: keyword list (with an optional default list taken from the original mod), regular-expression rules (with a safety check), blocked users, role filters per platform, per-platform mute, and the notification sound (presets, volume);
* browse the **history** in pages: pin, replay in the world, block the user, delete;
* switch the language (Vietnamese / English) and read the credits.

**On a comment:** hit it to remove it (if *click to remove* is on), or interact with it (or aim the Stream Remote at it) for the comment menu: pin / unpin (pinned comments never expire; up to 5), delete, block the user, replay, mute the platform.

**Commands** (available to everyone; `/connect` itself needs cheats):

| Command | Does |
|---|---|
| `/tysc:menu` | open the main menu |
| `/tysc:remote` | give the Stream Remote item |
| `/tysc:start`, `/tysc:stop` | connect / disconnect the platforms through the Bridge |
| `/tysc:status` | link and platform status |
| `/tysc:test <text>` | send a test comment |
| `/tysc:clear` | remove all floating comments |
| `/tysc:lang <en\|vi>` | change your language |
| `/tysc:banword <add\|remove\|list> [word]` | manage the keyword filter |
| `/tysc:blockuser <add\|remove\|list> [name]` | manage blocked users |
| `/tysc:help` | list the commands |

**Chat commands** typed into the Minecraft chat while connected (they reach the Bridge over the WebSocket; the Bridge answers in game): `!tysc start`, `!tysc stop`, `!tysc status`, `!tysc test <text>`, `!tysc <twitch|youtube|kick|tiktok> <channel>`, `!tysc enable <platform> on|off` (`!stream` works as a prefix too). The add-on can also drive the Bridge through a scoreboard channel (*experimental*). Both are optional: **the Dashboard always works**.

Stream content (names, messages) is never translated; only the interface is (Vietnamese and English).

---

## Feature parity with the Java mod

*Complete* = implemented in full and exercised by automated tests against simulations. *Partial* = implemented, but with a documented Bedrock limitation or only an approximation of the original. *Unsupported* = not possible on Bedrock or not implemented (alternative given). **None of these statuses means "verified in real Minecraft"** - see [Verification](#verification-and-honest-status).

| Feature of the Java mod | Status | Notes in the Bedrock port |
|---|---|---|
| Twitch chat | **Complete** | Anonymous read-only chat connection; Twitch and 7TV emotes, badges |
| YouTube Live chat | **Complete** | Unofficial endpoints (can change or break); never tried live |
| Kick chat | **Complete** | Unofficial; the lookup may be blocked - then use the chatroom id box; never tried live |
| TikTok LIVE chat | **Complete** | Unofficial; never tried live |
| TikTok gifts and follows, separate switches, default off | **Complete** | In the Bridge and in the add-on |
| Several platforms at once, per-platform enable / channel / connect / disconnect | **Complete** | Dashboard, in-game menu and chat commands |
| Floating 3D comments (placement, lifetime, fall, limit, spawn chance, line width and count) | **Complete** | Custom entity whose name tag is the text; the look differs from the Java mod |
| Pin, unpin, delete, block user, replay, mute platform; hit to remove | **Complete** | Touch menus and the Stream Remote item |
| HUD chat | **Partial** | Action bar only: no corner placement; visibility with open screens is unverified |
| Emotes, emoji, role badges | **Partial** | Images in the Dashboard preview; in game emote names are tinted text, emoji and badges are icons from an own glyph sheet (add-ons cannot load images from the internet) |
| Message history | **Partial** | Pages, replay, pin, block, delete; **not kept** when the world is reloaded (pinned comments are) |
| Keyword filter, default list from the original, blocked users, role filters, per-platform mute, spawn chance | **Complete** | The automatic keyword filter is off by default |
| Regular-expression filters | **Partial** | Patterns are checked for safety; very long ones or nested quantifiers are rejected |
| Notification sound | **Complete** | Own generated sound plus vanilla presets, volume, per platform |
| Interface in Vietnamese and English, switch in the menu and in the apps | **Complete** | The other languages of the Java mod are not translated |
| Message scale, panel colours and borders, dragging pinned messages | **Unsupported** | No Bedrock API; use line width / lines, placement and lifetime |
| Key bindings (`]`, `[`), Java config screen, `/streamchat`, `/minestream` | **Unsupported** | Replaced by the menus, the Stream Remote item and the `/tysc:` commands |
| Bedrock Dedicated Server | **Unsupported** | The needed network API is beta and server-only |
| Performance presets for low-end devices | **Complete** | Not measured on a real device |

**Added by this port (not in the Java mod):** the Bridge with its web Dashboard, the Android app that runs the Bridge, the Termux and PC launchers, the add-on's menu in two languages.

---

## Verification and honest status

Everything below is what was actually done. Nothing else is claimed.

| Part | How it was checked | Result | **Not** checked |
|---|---|---|---|
| Add-on scripts | 68 automated tests run the real scripts against a **simulated** `@minecraft/server` / `server-ui` (commands, menus in both languages, comments, pinning, filters, history, sound, link protocol, control channel, rendering fuzz test); TypeScript check against the real `@minecraft/server` 2.1.0 / `server-ui` 2.0.0 typings; `tools/validate.mjs` (manifests, UUIDs, references, forbidden APIs) | passed | **Not tested in real Minecraft** (any version, any device): looks, performance, touch menus, the `/connect` handshake, the control channel, the 1.21.110 minimum |
| Bridge | 93 offline tests on Node.js 18.20.4 and 22 (also with the Unicode tables the Android runtime needs): wire protocol samples shared with the add-on tests, Minecraft WebSocket server with a fake client, Dashboard API, configuration, every connector against recorded sample frames and mock servers | passed | YouTube, Kick and TikTok were **never contacted**; Twitch: connection only |
| Android app - build | built by GitHub Actions for `arm64-v8a` + `armeabi-v7a`; APK inspected (native libraries, signature, assets) | built | the ARM builds were **never executed** |
| Android app - run | installed and driven through its touch UI on two Android **emulators** (Android 14 / API 34 and Android 10 / API 29, x86_64) with a **simulated** Minecraft client: Start / Stop, Dashboard inside the app, test message, WebSocket protocol, saved settings, foreground service, process kill and automatic restart, 20 s in the background | 63 of 63 checks passed on each | **No physical device.** No real Minecraft. Battery / Doze behaviour. Settings screen operations (ports, LAN + token, export / import / reset) |
| Live platforms | from inside the app on both emulators the Bridge connected to the Twitch chat server (within 1 s) | connected | **no chat message was received** in the 30-second probe; YouTube / Kick / TikTok not tried |
| PC launchers | format checks; the same Bridge code runs under Node.js 18 and 22 on Linux in the tests | - | not run on Windows or macOS in this project |
| Termux | the launcher is unchanged; format check | - | not run in Termux in this project |

The "emulator" runs and their logs are public in the *Actions* tab of the repository. An emulator is **not** a physical device: real phones differ in CPU (ARM), memory, battery management and vendor changes to Android.

---

## Known limitations

* The add-on has not been seen running in real Minecraft; expect surprises on first contact and please report them.
* YouTube, Kick and TikTok chat rely on **unofficial** endpoints that can change or stop working at any time; the Bridge then shows an error state instead of pretending to work. Their terms of service apply to you.
* Bedrock Dedicated Server is not supported. Realms, iOS and consoles are unverified.
* The APK contains Node.js without ICU: Unicode normalisation (NFC) of user names is not applied in the Android app, so names that differ only in composed / decomposed characters can look different to the filters than on a PC.
* The phone APK contains ARM libraries only (arm64-v8a and armeabi-v7a): it does not run on x86 / x86_64 Android devices. On devices that use 16 KB memory pages the embedded Node.js may fail to load (the app says so and points to Termux).
* The APK is sideloaded and signed with a public development key ([above](#downloads)); it is not on Google Play.
* One game-world session per `/connect`: reconnect after rejoining.
* No more than the original's feature set: see the [table](#feature-parity-with-the-java-mod).

---

## Troubleshooting

| Problem | Try |
|---|---|
| `/connect` fails | Is the Bridge **Running**? Cheats on? *Require Encrypted Websockets* off? Right address and port (`19131`)? Same Wi-Fi for another device? A PC firewall may ask to allow Node.js - allow it for private networks. |
| Connected, but no comments | Send the **test message** from the Dashboard. If it appears, the problem is the platform side (channel name, stream not live, platform switched off). If not, check `/tysc:status` and that the add-on's packs are active. |
| A platform shows *error* | YouTube / Kick / TikTok use unofficial endpoints and may be blocked or changed. Check the channel is live and spelled correctly; for Kick try the chatroom id box. |
| *Port already in use* | Another app uses 19131 or 8787. Change the port (Settings in the app, `--port` / `--web-port` on PC) and use the new port in `/connect`. |
| The app stops when the screen turns off | **Battery settings** > allow unrestricted use; keep *keep CPU and Wi-Fi awake* on. |
| *Could not start* / *keeps stopping* | Open the console log at the bottom of the main screen; it shows the last lines. If the embedded Node.js cannot load on your phone, use Termux. |
| The APK will not install | Allow *install unknown apps* for your browser / file manager. A different signature than your installed version (only if the project ever switches keys) needs an uninstall first - **export the configuration** before. |
| Dashboard asks for a token | Open the address the Bridge printed (it contains `?token=...`), or the one the app shows. |
| Windows: `127.0.0.1` does not work in Minecraft | Use the PC's LAN address printed by the Bridge. *(Not verified.)* |

---

## Build and test from source

This repository contains the Bridge (`bridge/`), the Android app (`android/`), the CI workflow and the documentation. The Minecraft add-on's sources are **not** part of this repository.

```sh
# Bridge tests (Node.js 18+)
cd bridge && npm ci && npm test

# Run the Bridge from source
node src/index.js --help
```

The Android app is built by GitHub Actions (`.github/workflows/android.yml`: Bridge tests on Node.js 18.20.4 and 22, build for ARM and x86_64, emulator tests on Android 14 and 10, and - on a version tag - the Release with `TakeYourStreamChatBridge.apk`, `TakeYourStreamChatBridge.zip` and `SHA256SUMS.txt`; the add-on is never attached). Architecture, local build, signing and the full list of limitations: [android/README.md](https://github.com/kingcatuia/tysc/blob/main/android/README.md). Bridge and protocol notes: [docs/ARCHITECTURE.md](https://github.com/kingcatuia/tysc/blob/main/docs/ARCHITECTURE.md). History: [CHANGELOG.md](https://github.com/kingcatuia/tysc/blob/main/CHANGELOG.md).

---

## Privacy and safety

* The Bridge reads **public** chat anonymously and read-only. No account, login, cookie of yours, API key or telemetry. Chat is kept in memory (the console log of the app is capped); only your platform settings are written to the configuration file.
* It talks only to the chat services (Twitch IRC, YouTube, Kick, TikTok) and to the public emote / image servers (7TV and the platforms' CDNs).
* The WebSocket port for Minecraft has no password (local network only); the Dashboard is local unless you enable LAN, and then it needs a token.
* The Android app asks only for: internet, network state, foreground service, wake lock and notifications. No storage, location, camera, microphone or contacts.

---

## Credits and licences

* **Original Mod Author: ijustseen** - the Java mod *Take Your Stream Chat* ([CurseForge](https://www.curseforge.com/minecraft/mc-mods/take-your-stream-chat), [Modrinth](https://modrinth.com/mod/take-your-stream-chat/), [GitHub](https://github.com/ijustseen/take-your-minestream)).
* **Bedrock Port Developer: King Cat Uia** - this port, the Bridge and the Android app.
* This project is released under the **MIT** licence ([LICENSE](LICENSE)). The original mod's licence text is kept unchanged in [LICENSE-ORIGINAL-UPSTREAM.txt](LICENSE-ORIGINAL-UPSTREAM.txt); the full notice, the third-party software (`ws`; Node.js inside the APK) and the trademark note are in [NOTICE](NOTICE).
* The code is a new implementation for Bedrock: no Java code, texture, sound, model or translation of the original mod was copied; all images and sounds were generated for this project; no official platform logo is used.
* Unofficial: not affiliated with or endorsed by ijustseen, Mojang, Microsoft, Twitch, YouTube (Google), Kick or TikTok (ByteDance).
