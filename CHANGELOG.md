# Changelog

All notable changes to **Take Your Stream Chat: Bedrock Edition** and **Take Your Stream Chat Bridge**.
Project owner and developer of the Bedrock port: **King Cat Uia**. Original mod: **ijustseen**.
Tiếng Việt: phần cuối tệp này / the Vietnamese summary is at the end of this file.

## 1.0.0 - 2026-12-11 (first release)

### Take Your Stream Chat Bridge (Node.js 18 or newer)

- Receives live chat from **Twitch** (anonymous, read-only IRC), **YouTube** (unofficial InnerTube), **Kick** (unofficial Pusher WebSocket) and **TikTok** (unofficial WebCast WebSocket); several platforms can run at the same time, each one can be enabled, given a channel, connected and disconnected on its own.
- TikTok gifts and follows are separate switches and are **off by default**.
- Local WebSocket server (default port `19131`) that Minecraft Bedrock connects to with `/connect`; the Bridge sends every chat message to the add-on as a `scriptevent`.
- Web dashboard (default `http://127.0.0.1:8787`): platform settings, start / stop, live chat preview with real emote images, test message, log, Vietnamese / English switch. Optional LAN access with an access token (`--lan`).
- Command line options: `--port`, `--web-port`, `--lan`, `--token`, `--config`, `--lang`, `--no-autostart`, `--open`, `--demo`, `--verbose`, `--version`, `--help`.
- Launchers for Windows (`start.bat`), Linux / macOS (`start.sh`) and Android Termux (`start-termux.sh`). Node.js is not bundled in the ZIP; the `ws` library is. The Android app below needs none of these.
- Rate limiting, de-duplication, message length limits and automatic reconnection with back-off.
- Console and dashboard in Vietnamese and English; chat content is never translated.

### Take Your Stream Chat Bridge for Android (APK) - new

- An installable Android app (Android 7.0+, `arm64-v8a` and `armeabi-v7a`) that runs the **whole Bridge on the phone**: install, open, **Start Bridge**, `/connect` from Minecraft. No Termux, no terminal commands, no separate Node.js. It is the primary way to run the Bridge on Android; the Termux launcher is unchanged and stays supported as the fallback.
- The app embeds Node.js 18.20.4 for Android (nodejs-mobile) and runs the **unchanged Bridge** (same connectors, WebSocket protocol and web Dashboard); the control screen is plain Android views, so it stays small and fast on low-end phones.
- Touch UI in Vietnamese and English: Start / Stop, status, the `/connect` commands with copy buttons (same device and LAN), platform summary with Connect all / Disconnect all, the Dashboard inside the app (platform switches, channels, connect / disconnect, test message, live chat preview with emote images, log) or in the browser, console log, battery settings, WebSocket port (default 19131), Dashboard port (default 8787), LAN access with an access token, language, keep-awake switch, configuration file export / import / reset, credits and **Open-source licences**.
- Runs as a foreground service with a notification in its own process; Stop shuts the Bridge down cleanly and ends the process; if Android kills it, it restarts by itself (crash-loop guard: at most 3 times in 2 minutes).
- Only six permissions (internet, network state, foreground service, wake lock, notifications); cleartext HTTP only to `127.0.0.1`; backups off.
- The Bridge got small compatibility changes for a Node.js **without ICU** (no `\p{...}` regex escapes, no `Intl`, no `os.networkInterfaces()`): the same character classes are built from generated Unicode tables when needed. Behaviour on PC and Termux is unchanged.
- Signed with a **public development key** committed to the repository (it keeps updates installable and is not a secret); a private key can be supplied through repository secrets. The Node.js licence texts are bundled and shown in the app.
- Built and released only by GitHub Actions: `TakeYourStreamChatBridge.apk`, `TakeYourStreamChatBridge.zip` and `SHA256SUMS.txt` are attached to the GitHub Release. **The Minecraft add-on is never attached to a Release** (the workflow refuses to).

### Take Your Stream Chat: Bedrock Edition (Behavior Pack + Resource Pack, Script API)

- Requires Minecraft Bedrock **1.21.110 or newer** (stable custom commands; the pack declares `@minecraft/server` 2.1.0 and `@minecraft/server-ui` 2.0.0).
- Floating 3D comments (a custom entity whose name tag carries the text), HUD chat on the action bar, or both; placement in front of or around the player, lifetime, fall time, maximum number of comments, spawn chance, line width and line count.
- Interaction: hit a comment to remove it, interact with it (or use the **Stream Remote** item) for the comment menu - pin / unpin, delete, block the user, replay, mute the platform.
- History (pages, replay, pin, block, delete), keyword filter with an optional default list taken from the original mod, regular-expression rules with a safety check, blocked users, role filters per platform, per-platform mute, notification sound with presets and volume, performance presets for low-end devices.
- Emoji / emote icons and platform and role badges drawn with glyphs generated for this project (no official logos).
- Menus work with touch (forms), the commands `/tysc:menu`, `/tysc:remote`, `/tysc:start`, `/tysc:stop`, `/tysc:status`, `/tysc:test`, `/tysc:clear`, `/tysc:lang`, `/tysc:banword`, `/tysc:blockuser`, `/tysc:help` and the Stream Remote item.
- Complete Vietnamese (`vi_VN`) and English (`en_US`) interface with a language switch in the menu; the credits are shown in the selected language.
- Add-on to Bridge control channel (experimental) so the in-game Connect / Disconnect buttons can drive the Bridge; the dashboard and the `!tysc` chat commands always work as alternatives.

### Verification performed (build environment only)

- Add-on: 68 automated tests that run the scripts against a simulated `@minecraft/server` / `@minecraft/server-ui` (commands, menus in both languages, bubbles, pinning, filters, history, sound, link protocol, control channel, rendering fuzz test), a TypeScript check against the real `@minecraft/server` 2.1.0 and `@minecraft/server-ui` 2.0.0 typings, and `tools/validate.mjs` (manifests, UUIDs, minimum engine version, references between the packs, forbidden APIs).
- Bridge: 93 offline tests on Node.js 18.20.4 and 22, also with the Unicode tables forced (protocol golden samples shared with the add-on tests, Minecraft WebSocket server with a fake client, dashboard API, configuration, every connector against recorded sample frames and mock servers).
- Android app: built by GitHub Actions for ARM and x86_64 and inspected (native libraries, signature, assets, licence texts); the x86_64 build was installed and driven through its touch UI on an **Android 14 (API 34)** and an **Android 10 (API 29) emulator** with a **simulated** Minecraft client - 63 checks on each, all passed: Start / Stop, Dashboard inside the app, WebSocket protocol, test message, saved settings, foreground service, `kill -9` and automatic restart, 20 s in the background, licence screen. From inside the app the Bridge reached the **connected** state on the live Twitch chat server (0 chat messages in 30 s).
- **Not done:** nothing was run in real Minecraft Bedrock; the Android app was **never run on a physical device** (and the ARM builds were never executed, only the x86_64 build on emulators); no real chat message was received from any platform (YouTube, Kick and TikTok were never contacted, Twitch only connected). See "Verification and honest status" in `README.md`.

### Not included / known differences from the Java mod

- Message scale, panel colours and borders, dragging pinned messages, key bindings and the Java configuration screen have no Bedrock equivalent; the other four interface languages of the Java mod are not translated (only Vietnamese and English).
- The add-on's history is not kept when the world is reloaded; pinned comments are.
- Bedrock Dedicated Server is not supported in 1.0.
- Android app: Unicode normalisation (NFC) of user names is not applied (the embedded Node.js has no ICU); `libnode.so` is built for 4 KB memory pages (a device with 16 KB pages may not load it); the phone APK has no x86 libraries; sideloading only.

## Tiếng Việt - tóm tắt phiên bản 1.0.0 (08-12-2026)

- **Bridge** (Node.js 18 trở lên): nhận chat trực tiếp từ Twitch, YouTube, Kick và TikTok (YouTube / Kick / TikTok dùng đầu nối không chính thức), chạy nhiều nền tảng cùng lúc, bật / tắt và kết nối từng nền tảng riêng, quà và lượt theo dõi TikTok là hai công tắc riêng và **mặc định tắt**. Có trang điều khiển web (mặc định `http://127.0.0.1:8787`), máy chủ WebSocket cho lệnh `/connect` (mặc định cổng `19131`), tệp chạy cho Windows, Linux / macOS và Android Termux, giao diện tiếng Việt và tiếng Anh.
- **Add-on** (Behavior Pack + Resource Pack): cần Minecraft Bedrock **1.21.110 trở lên**. Bình luận 3D nổi, HUD trên thanh hành động, ghim / bỏ ghim / xóa / chặn người dùng / phát lại, lịch sử, lọc từ khóa và regex, tắt tiếng từng nền tảng, âm thanh thông báo, thiết lập hiệu năng cho máy yếu, giao diện đầy đủ tiếng Việt và tiếng Anh.
- **Ứng dụng Android (APK)**: chạy toàn bộ Bridge ngay trên điện thoại (Android 7.0 trở lên, ARM): cài, mở, bấm **Khởi động Bridge**, gõ `/connect` trong Minecraft - không cần Termux, không gõ lệnh, không cài Node.js. Bên trong là Node.js 18.20.4 cho Android và Bridge **không viết lại**. Giao diện cảm ứng tiếng Việt / tiếng Anh, dịch vụ nền, tự khởi động lại khi bị hệ thống tắt, cổng và LAN tùy chỉnh, Dashboard ngay trong ứng dụng, xuất / nhập cấu hình, màn hình giấy phép. Cách Termux vẫn giữ nguyên làm phương án dự phòng. APK ký bằng khóa phát triển công khai.
- **Đã kiểm tra:** 68 bài test Add-on trên môi trường giả lập, kiểm tra kiểu theo typings chính thức, 93 bài test Bridge ngoại tuyến, công cụ `validate`; ứng dụng Android được build bằng GitHub Actions và chạy trên **hai máy ảo** (Android 14 và Android 10) với Minecraft **giả lập**: 63/63 kiểm tra đạt; từ trong ứng dụng, Bridge đã kết nối được tới máy chủ chat Twitch (không nhận được tin nhắn nào trong 30 giây).
- **Chưa làm:** chưa chạy trong Minecraft Bedrock thật; ứng dụng Android **chưa từng chạy trên thiết bị thật** (bản ARM chưa từng được chạy, chỉ bản x86_64 trên máy ảo); chưa nhận tin nhắn chat thật từ nền tảng nào (YouTube, Kick, TikTok chưa từng được kết nối, Twitch mới chỉ kết nối). Xem mục "Kiểm thử và tình trạng thực tế" trong `README_VI.md`.
