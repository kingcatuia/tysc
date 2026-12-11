# Take Your Stream Chat Bridge - Android app (APK)

An installable Android app that runs the **whole Bridge on the phone**: install, open, press **Start Bridge**, type `/connect` in Minecraft.
No Termux, no terminal, no `.sh` file, no separate Node.js install.

> **Tiếng Việt:** hướng dẫn cài đặt và sử dụng nằm trong [`README_VI.md`](../README_VI.md) (mục "Ứng dụng Android"). Tệp này viết cho người bảo trì: kiến trúc, cách build, kiểm thử và giới hạn.

Original Java mod: **ijustseen**. Bedrock port: **King Cat Uia**. Licence: MIT (see [`LICENSE`](../LICENSE) and [`NOTICE`](../NOTICE)).

---

## 1. Status in one paragraph

The app is built by GitHub Actions and has been **installed and driven through its touch UI on two Android emulators** (Android 14 / API 34 and Android 10 / API 29, x86_64) with a **simulated** Minecraft client: 62 automated checks passed on each. It has **not** been run on a physical phone, the ARM builds that people download were compiled but never executed in CI, it has never been connected to real Minecraft, and only the connection to the Twitch chat server (not a single real chat message) was tried live. Details and the full list of what is *not* covered are in [section 6](#6-tests-and-what-they-prove) and [section 7](#7-known-limitations).

The Termux method (`bridge/start-termux.sh`) is untouched and stays the fallback ([section 8](#8-the-termux-fallback-is-unchanged)).

---

## 2. How it works

### 2.1 Two processes

```
 UI process (io.github.kingcatuia.tysc)                  :node process (BridgeService)
 ┌─────────────────────────────────────┐                  ┌────────────────────────────────────────────┐
 │ MainActivity      start / stop /    │  startService    │ BridgeService (foreground service)         │
 │                   status / console  │ ───────────────► │   unpack assets/node-project.zip           │
 │ SettingsActivity  ports, LAN, token │                  │   thread "tysc-node" (4 MB stack)          │
 │                   language, config  │                  │     └─ libnode.so: node::Start(argv)       │
 │ DashboardActivity WebView ──────────┼─ http://127.0.0.1:<web-port>/  ──► Node.js runs bridge/src/android.js
 └─────────────────────────────────────┘                  │         └─ the normal Bridge (src/index.js) │
            ▲   run/status.json, run/console.log (files)  └────────────────────────────────────────────┘
            └──────────────────────────────────────────────────────┘
```

* The Bridge is the **unchanged Node.js Bridge** (`bridge/src/**`, `bridge/web/**`, the `ws` package). Nothing was rewritten in Java: Twitch / YouTube / Kick / TikTok connectors, the WebSocket protocol for Minecraft and the web Dashboard are the same files that PC and Termux use.
* Node.js is **nodejs-mobile 18.20.4** (Node.js 18 built for Android, `libnode.so`), loaded by a few lines of JNI (`app/src/main/cpp/tysc_native.cpp`). Its stdout / stderr go to logcat (tags `TYSC-Node` and `nodejs`).
* Node.js can be started **only once per process** and cannot be restarted inside it. Therefore the service runs in its own process (`android:process=":node"`) and **Stop ends that process** after Node.js has shut down cleanly.
* The control screen is plain Android views (no AndroidX, no Kotlin runtime) to keep the APK small and fast on low-end phones. The Dashboard is the existing web page shown in a `WebView`; platform switches, channels, connect / disconnect, test message, live chat preview with emote images and the log are that web page.

### 2.2 Files shared by the app and Node.js

Everything lives in the private storage of the app (`files/`). `allowBackup` is off.

| File | Written by | Meaning |
|---|---|---|
| `node/` | app | The Bridge sources unpacked from `assets/node-project.zip` (again after every install / update). |
| `data/tysc-bridge.config.json` | Bridge | Platform settings (enabled, channel, TikTok gifts / follows ...). Export / Import / Reset are in Settings. |
| `run/stop` | app | "Shut down now". |
| `run/status.json` | Bridge launcher | `{state: starting / running / stopping / stopped / error, code, message, wsPort, webPort, node, arch, ...}` (atomic write). |
| `run/desired` | app | `running <time>` or `stopped`. Survives the death of the process: Android restarts a killed service only when this says `running`. |
| `run/console.log` | Bridge launcher | Console output of the Bridge, capped (above 200 KB only the newest 100 KB stay). Shown in the app. |
| `run/lan-ips.txt` | app | LAN addresses of the phone (`os.networkInterfaces()` is not usable inside nodejs-mobile). |
| `run/restarts.log` | app | Times of automatic restarts (crash-loop guard). |

Environment given to Node.js: `TYSC_RUN_DIR`, `TYSC_LAN_IPS_FILE`, `HOME` (= `files/data`), `TMPDIR`. Arguments: `node --max-old-space-size=192 files/node/src/android.js --config <config> --port <ws> --web-port <web> --lang <vi|en> [--lan] [--token <t>]` - exactly the normal command-line options of the Bridge.

### 2.3 Life cycle

* **Start** - `MainActivity` starts `BridgeService` as a foreground service (notification channel "Bridge status"). The service writes `desired=running`, optionally takes a partial wake lock and a Wi-Fi lock (Settings > "Keep the CPU and Wi-Fi awake", on by default), unpacks the Node.js project if needed, publishes the LAN addresses and starts Node.js. The launcher first probes both ports (`EADDRINUSE` becomes a clear error that names the port), then the Bridge starts and `status.json` becomes `running`. If nothing answers within 60 s the start is reported as failed.
* **Stop** - the app writes `desired=stopped` first (so Android cannot bring it back), then `run/stop`. The Bridge closes platform connections and both servers (about 2.5 s on the emulators), then the service kills its own process. If Node.js has not finished after 6 s the process is ended anyway.
* **The system kills the process** (memory pressure) - the service is `START_STICKY`: Android restarts it with a null intent; if `desired` says `running` the Bridge starts again by itself and the last lines of logcat are appended to the console log. A **crash-loop guard** gives up after 3 automatic restarts within 2 minutes ("The Bridge keeps stopping unexpectedly ...") instead of draining the battery. A user "Force stop" in Android settings is respected by Android itself: nothing restarts until the app is opened again.
* **Foreground service type `specialUse`** (declared with its permission and a property that describes the use). On Android 13+ the app asks for the notification permission; without it the service still runs, but the notification is hidden.

### 2.4 Changes made to the Bridge for Android (PC and Termux behaviour unchanged)

| Change | Why |
|---|---|
| `bridge/src/android.js` (new launcher, used **only** by the app) | Run directory protocol of 2.2, port probing, console file, clean shutdown on `run/stop`. |
| `bridge/src/unicode.js` + `unicode-tables.js` (generated by `bridge/scripts/gen-unicode-tables.mjs`) | **nodejs-mobile is built without ICU**: regex escapes such as `\p{L}` are a *SyntaxError at load time*, which ends the whole Node.js process. On such a runtime the same character classes are generated from tables; everywhere else the real `\p{...}` regexes are used. A unit test compares the tables with the native escapes over planes 0-3 and 14, and runs the modules in a child process with and without the tables (`TYSC_NO_UNICODE_PROPERTIES=1` forces the tables). This was found by the first emulator run (crash loop) - see the history in `CHANGELOG.md`. |
| `bridge/src/netinfo.js` | LAN addresses come from `TYSC_LAN_IPS_FILE` when it is set; `os.networkInterfaces()` is guarded. |
| `bridge/src/platforms/tiktok.js` | `Intl` is guarded (not present without ICU). |

A consequence that is **not** fixed: without ICU `String.prototype.normalize` does nothing, so Unicode normalisation (NFC) of user names is not applied in the app. Display names that differ only by composed / decomposed characters can therefore look different to the block-user and keyword filters than on a PC.

### 2.5 Permissions (only these six)

| Permission | Used for |
|---|---|
| `INTERNET`, `ACCESS_NETWORK_STATE` | chat platforms, local WebSocket / HTTP servers |
| `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_SPECIAL_USE` | keep the Bridge alive while Minecraft is in the foreground |
| `WAKE_LOCK` | optional "keep awake" switch |
| `POST_NOTIFICATIONS` | the foreground-service notification (Android 13+) |

No storage, location, camera, microphone or contacts. Cleartext HTTP is allowed **only** to `127.0.0.1` / `localhost` (`network_security_config.xml`); everything else needs TLS. The Dashboard is bound to `127.0.0.1` unless "LAN" is switched on, and then a token is required. A token can also be set without LAN: it protects the loopback Dashboard from other apps on the same phone (any app can open `127.0.0.1` ports).

---

## 3. Building

### 3.1 With GitHub Actions (the supported way)

`.github/workflows/android.yml`:

| Job | What it does |
|---|---|
| `bridge-tests` | The Bridge's own test suite on **Node.js 18.20.4** (the version inside the APK) and Node.js 22, plus a second run with `TYSC_NO_UNICODE_PROPERTIES=1`. |
| `build` (matrix) | `phone` = `arm64-v8a` + `armeabi-v7a` -> `TakeYourStreamChatBridge.apk` (what people install); `emulator` = `x86_64` -> a test-only APK. Downloads nodejs-mobile (**SHA-256 pinned**), builds with Gradle, prints an `aapt2` / `apksigner` report and fails when a native library, `assets/node-project.zip` or `assets/licenses.txt` is missing. |
| `emulator` (matrix API 34 and 29) | Installs the x86_64 test APK on an Android emulator and runs `android/ci/emulator-smoke.sh` ([section 6](#6-tests-and-what-they-prove)). |
| `release` | Only on a tag `v*`, only when `build` and `emulator` succeeded: attaches `TakeYourStreamChatBridge.apk`, `TakeYourStreamChatBridge.zip` (the PC / Termux Bridge) and `SHA256SUMS.txt`. A guard refuses to attach `.mcaddon` / `.mcpack`: **the Minecraft add-on is never distributed through GitHub Releases or Actions.** |

**Publishing a release.** Make a tag `v1.0.0` (any `v*`) on the commit to publish. Either push it with git (`git tag v1.0.0 && git push origin v1.0.0`) or make it on the GitHub web page: *Releases -> Draft a new release -> Choose a tag -> type `v1.0.0` -> Create new tag on publish -> Target: `main` -> Publish release*. The run for that tag builds and tests everything again; when it succeeds, the `release` job creates the release or - when you made it by hand - attaches the three files to it and writes the notes if the description is empty (text you wrote is never overwritten). The links `https://github.com/kingcatuia/tysc/releases/latest/download/<file>` work only after that job has finished (about 25 minutes). If a job fails for a reason unrelated to the code (an emulator that did not start, a network error), open the run and use *Re-run failed jobs*.

### 3.2 Locally

Needs: Android SDK (platform 35), NDK `27.3.13750724`, CMake `3.31.5`, JDK 17, Node.js 18+ and npm.

```bash
# 1. the "ws" dependency of the Bridge (the only runtime dependency)
(cd bridge && npm ci --omit=dev --ignore-scripts)

# 2. libnode.so (nodejs-mobile, Node.js 18.20.4 for Android) - not stored in the repository
curl -fsSL -o nodejs-mobile.zip https://github.com/nodejs-mobile/nodejs-mobile/releases/download/v18.20.4/nodejs-mobile-v18.20.4-android.zip
echo "bd7321eaa1a7602fbe0bb87302df2d79d87835cf4363fbdd17c350dbb485c2af  nodejs-mobile.zip" | sha256sum -c -
unzip -q nodejs-mobile.zip -d nodejs-mobile
for abi in arm64-v8a armeabi-v7a; do
  mkdir -p android/app/src/main/jniLibs/$abi
  cp "$(find nodejs-mobile -path "*/bin/$abi/libnode.so" | head -n 1)" android/app/src/main/jniLibs/$abi/libnode.so
done

# 3. build
cd android && ./gradlew assembleRelease        # app/build/outputs/apk/release/app-release.apk
```

Gradle properties: `-Ptysc.abis=arm64-v8a` (default `arm64-v8a,armeabi-v7a`; the CI emulator build uses `x86_64`), `-Ptysc.versionCode=<n>` (CI: the run number), `-Ptysc.versionName=<x.y.z>`. The build packs the Bridge into `assets/node-project.zip` and the licence texts into `assets/licenses.txt`. The APK is compressed (`useLegacyPackaging`), about 31 MB for the two ARM ABIs; `libnode.so` alone is 62 MB uncompressed for arm64.

The sandbox in which this project was written has no Android SDK and no access to Google's Maven repository, so **the APK has only ever been built by GitHub Actions**.

### 3.3 Licences inside the app

Node.js is MIT-style licensed and must be accompanied by its licence. The build concatenates `NOTICE`, `LICENSE`, `LICENSE-ORIGINAL-UPSTREAM.txt`, the licence of `ws` and **the unchanged licence file of the nodejs-mobile tag v18.20.4** (`android/licenses/NODEJS-LICENSE.txt`) into `assets/licenses.txt`; the main screen has an **Open-source licences** button that shows it, together with the credits (exact wording, in the selected language).

---

## 4. Signing

The release APK is signed (APK Signature Scheme v2; `minSdk` is 24) with a **public development key** committed to the repository:

| | |
|---|---|
| Key store | `android/dev-signing.keystore` (alias `tysc`, password `tysc-dev-key`) |
| Owner | `CN=Take Your Stream Chat Bridge (public development key), O=King Cat Uia` |
| Valid | 2026-12-09 to 2126-11-15 |
| Certificate SHA-256 | `CC:FE:47:CE:60:BF:E8:8B:F6:A9:1C:4E:B1:A6:28:29:3C:1C:43:13:DD:42:2E:92:82:96:5B:25:76:7E:9B:B5` |

This key keeps **updates installable** (every build is signed with the same key). It is **not a secret**: anybody can sign a different APK with it, so a matching signature does **not** prove who built a file. Check the downloaded files against `SHA256SUMS.txt` of the Release and download only from the Releases page of this repository. Android and Play Protect may show an "unknown developer" warning for any sideloaded APK.

**To use a private key** (recommended once the project owner wants a trusted identity): create a key store, then add four repository secrets - `TYSC_KEYSTORE_B64` (`base64 -w0 release.keystore`), `TYSC_KEYSTORE_PASSWORD`, `TYSC_KEY_ALIAS`, `TYSC_KEY_PASSWORD`. The workflow then signs with it and the release notes show the new certificate fingerprint. Android refuses to update an app that was signed with another key: users must **export their configuration** (Settings > Configuration file > Export), uninstall the old app and install the new one.

---

## 5. Source layout

```
android/
  app/src/main/java/io/github/kingcatuia/tysc/   MainActivity, SettingsActivity, DashboardActivity, BridgeService, NodeBridge,
                                                 NodeProject, BridgeClient, Store, Status, Prefs, Lang, Net
  app/src/main/cpp/                              tysc_native.cpp (JNI: node::Start + logcat pump), CMakeLists.txt
  app/src/main/res/                              layouts, values (English default) and values-vi (Vietnamese), icons, network config
  ci/                                            emulator-smoke.sh, smoke_bridge.mjs (fake Minecraft client), ui.py (uiautomator driver)
  licenses/NODEJS-LICENSE.txt                    licence file of nodejs-mobile v18.20.4, unchanged
  dev-signing.keystore                           the public development key (section 4)
  tools/gen_icons.py                             generates the launcher icons (original artwork, no platform logos)
```

Interface strings: 111 keys in English and Vietnamese (`values/strings.xml`, `values-vi/strings.xml`), checked for identical keys and placeholders by `node tools/validate.mjs`. Stream content (names, messages) is never translated. The language is chosen in Settings; the running Bridge follows it at once.

---

## 6. Tests and what they prove

**Simulated / emulator evidence - not a physical device.** The `emulator` job uses `x86_64` Google-APIs emulator images (API 34 and API 29) on a GitHub Actions runner. The test APK has the same Java code and the same JavaScript as the phone APK; it differs in the native libraries (x86_64 instead of ARM) and in nothing else.

`android/ci/emulator-smoke.sh` (63 checks per emulator; all 63 passed on both emulators in the last full run) does, in order:

1. installs the APK, launches `MainActivity`, taps **Start Bridge** through the real touch UI (uiautomator);
2. waits for the Dashboard port, then checks the Bridge **from outside** with `smoke_bridge.mjs`: web page served, `/api/state` (four platforms, Twitch the only one enabled by default, TikTok gifts and follows off), WebSocket server listening, SSE feed;
3. connects a **fake Minecraft client** (the Bedrock `/connect` protocol): `PlayerMessage` subscription, `tysc:hello`, four `tysc:status`, a test message arriving as `scriptevent tysc:msg` **and** in the live feed, the in-game command `!tysc test`, `bad_command` for an unknown command, detection of the closed session;
4. checks the **foreground service**, the separate `:node` process and the notification;
5. opens the **Dashboard inside the app** (`DashboardActivity`, WebView);
6. opens the **licence screen**;
7. a **live probe**: from inside the app the Bridge opens an anonymous read-only connection to the public Twitch chat server (informational, never fails the run);
8. saves a channel, **Stop** + **Start**, checks that the setting persisted;
9. **`kill -9` of the Node.js process**, then checks that the Bridge comes back by itself and passes the full check again;
10. keeps the app in the **background for 20 s** and checks that the Bridge still answers;
11. **Stop** through the touch UI: ports closed, the Node.js process ended, UI back to "Stopped"; no `FATAL EXCEPTION` in logcat.

Measured live: Twitch reached the state **connected within 1 s** from inside the app on both emulators (so DNS, TLS and the WebSocket / TCP client of nodejs-mobile work), and **0 chat messages arrived in 30 s** - the probe channel is not guaranteed to be talking, so receiving real chat is still **unverified**.

Other automated checks: the Bridge suite (93 tests, Node.js 18.20.4 and 22, with and without the Unicode tables), `node tools/validate.mjs` (manifest, permissions, resources, credits, workflow guard) and an APK report in every `build` job.

---

## 7. Known limitations

* **Not tested on a physical phone**, in particular not on low-end devices, vendor ROMs with aggressive battery managers, Android 15+ or Doze. The 20-second background test of the emulator is not a battery test.
* **ARM never executed in CI.** The APK people download (`arm64-v8a` + `armeabi-v7a`) was built and inspected (native libraries present, signature valid) but only the x86_64 build was run.
* **No real Minecraft** was connected, only a simulated client; whether `/connect ws://127.0.0.1:19131` works from Minecraft on the same phone has not been verified (it should, it is the same protocol, but it was not observed).
* **Only Twitch was contacted live, and only to connect.** YouTube, Kick and TikTok use unofficial endpoints and have never been contacted; they can stop working at any time.
* Settings operations (ports, LAN + token, language, keep-awake, configuration export / import / reset), entering a channel by touch inside the Dashboard WebView and the Android 13+ notification prompt were **not** driven by the emulator test (the channel and platform actions were exercised through the Bridge's HTTP API instead).
* `libnode.so` is built for 4 KB memory pages. On a device that runs with **16 KB pages** it may fail to load; the app then says that the embedded Node.js could not be loaded and points to Termux.
* No ICU in nodejs-mobile: no NFC normalisation, no `Intl` (see 2.4).
* One Node.js instance per process: starting is slower than a normal app (unpacking the first time, then a few seconds); stopping ends the process.
* `--max-old-space-size=192` protects low-end phones; a very busy multi-platform session on a phone with little free memory may still be killed by Android (the Bridge then restarts by itself, at most 3 times in 2 minutes).
* Signed with a public development key (section 4); sideloading only, not published on Google Play.
* The main screen is long: on small screens some buttons are below the fold (scroll).

---

## 8. The Termux fallback is unchanged

`bridge/start-termux.sh`, `bridge/src/index.js` and everything the PC and Termux users run were not changed in behaviour. The APK work only **added** files (`android.js`, the Unicode tables, the `android/` folder) and made four modules (`netinfo.js`, `protocol.js`, `youtube.js`, `tiktok.js`) work on a Node.js without ICU; on normal Node.js they behave as before, and the whole Bridge test suite also runs with the tables forced. `node tools/validate.mjs` checks that `start-termux.sh` still starts `src/index.js`. If the app cannot run on a device, use the Termux method from the main [`README.md`](../README.md); it is not removed and it is not deprecated.

---

## 9. Licences

Project: MIT. Original mod "Take Your Stream Chat": **ijustseen** (its licence text is kept in `LICENSE-ORIGINAL-UPSTREAM.txt`). Bedrock port and Bridge: **King Cat Uia**. Bundled software: **Node.js 18.20.4 for Android** (nodejs-mobile), **ws** (MIT). Unofficial and not affiliated with Mojang, Microsoft, Twitch, YouTube, Kick or TikTok.
