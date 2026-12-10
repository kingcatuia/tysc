# Changelog

All notable changes to **Take Your Stream Chat: Bedrock Edition** and **Take Your Stream Chat Bridge**.
Project owner and developer of the Bedrock port: **King Cat Uia**. Original mod: **ijustseen**.
Tiếng Việt: phần cuối tệp này / the Vietnamese summary is at the end of this file.

## 1.0.0 - 2026-12-08 (first release)

### Take Your Stream Chat Bridge (Node.js 18 or newer)

- Receives live chat from **Twitch** (anonymous, read-only IRC), **YouTube** (unofficial InnerTube), **Kick** (unofficial Pusher WebSocket) and **TikTok** (unofficial WebCast WebSocket); several platforms can run at the same time, each one can be enabled, given a channel, connected and disconnected on its own.
- TikTok gifts and follows are separate switches and are **off by default**.
- Local WebSocket server (default port `19131`) that Minecraft Bedrock connects to with `/connect`; the Bridge sends every chat message to the add-on as a `scriptevent`.
- Web dashboard (default `http://127.0.0.1:8787`): platform settings, start / stop, live chat preview with real emote images, test message, log, Vietnamese / English switch. Optional LAN access with an access token (`--lan`).
- Command line options: `--port`, `--web-port`, `--lan`, `--token`, `--config`, `--lang`, `--no-autostart`, `--open`, `--demo`, `--verbose`, `--version`, `--help`.
- Launchers for Windows (`start.bat`), Linux / macOS (`start.sh`) and Android Termux (`start-termux.sh`). Node.js is not bundled; the `ws` library is.
- Rate limiting, de-duplication, message length limits and automatic reconnection with back-off.
- Console and dashboard in Vietnamese and English; chat content is never translated.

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
- Bridge: 80 offline tests (protocol golden samples shared with the add-on tests, Minecraft WebSocket server with a fake client, dashboard API, configuration, every connector against recorded sample frames and mock servers).
- **Not done:** nothing was run in real Minecraft Bedrock, and nothing was run against the live Twitch, YouTube, Kick or TikTok services. See "Verification and honest status" in `README.md`.

### Not included / known differences from the Java mod

- Message scale, panel colours and borders, dragging pinned messages, key bindings and the Java configuration screen have no Bedrock equivalent; the other four interface languages of the Java mod are not translated (only Vietnamese and English).
- The add-on's history is not kept when the world is reloaded; pinned comments are.
- Bedrock Dedicated Server is not supported in 1.0.

## Tiếng Việt - tóm tắt phiên bản 1.0.0 (08-12-2026)

- **Bridge** (Node.js 18 trở lên): nhận chat trực tiếp từ Twitch, YouTube, Kick và TikTok (YouTube / Kick / TikTok dùng đầu nối không chính thức), chạy nhiều nền tảng cùng lúc, bật / tắt và kết nối từng nền tảng riêng, quà và lượt theo dõi TikTok là hai công tắc riêng và **mặc định tắt**. Có trang điều khiển web (mặc định `http://127.0.0.1:8787`), máy chủ WebSocket cho lệnh `/connect` (mặc định cổng `19131`), tệp chạy cho Windows, Linux / macOS và Android Termux, giao diện tiếng Việt và tiếng Anh.
- **Add-on** (Behavior Pack + Resource Pack): cần Minecraft Bedrock **1.21.110 trở lên**. Bình luận 3D nổi, HUD trên thanh hành động, ghim / bỏ ghim / xóa / chặn người dùng / phát lại, lịch sử, lọc từ khóa và regex, tắt tiếng từng nền tảng, âm thanh thông báo, thiết lập hiệu năng cho máy yếu, giao diện đầy đủ tiếng Việt và tiếng Anh.
- **Đã kiểm tra:** 68 bài test Add-on trên môi trường giả lập, kiểm tra kiểu theo typings chính thức, 80 bài test Bridge ngoại tuyến, công cụ `validate`.
- **Chưa làm:** chưa chạy trong Minecraft Bedrock thật và chưa thử với các dịch vụ livestream thật. Xem mục "Xác minh và tình trạng thực tế" trong `README_VI.md`.
