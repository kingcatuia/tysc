"English" (README.md) | Tiếng Việt

Take Your Stream Chat Link: Bedrock Edition

Tác giả bản gốc: ijustseen
Người thực hiện bản port Bedrock: King Cat Uia

Đưa chat livestream của bạn - Twitch, YouTube, Kick và TikTok - vào Minecraft Bedrock Edition, dưới dạng bình luận 3D bay lơ lửng và/hoặc chat HUD.

Đây là bản port cộng đồng, không chính thức, của mod Java Take Your Stream Chat (NeoForge, phiên bản 2.1.1) của ijustseen, kèm Take Your Stream Chat Bridge: ứng dụng nhỏ lấy chat rồi chuyển vào game.

English: "README tiếng Anh" (README.md) - "Kho mã nguồn" (https://github.com/kingcatuia/tysc)ode.js" (https://nodejs.org) 18 trở lên (bản LTS là đủ). Node.js không nằm trong ZIP; thư viện duy nhất cần dùng ("ws") thì có sẵn.

1. Tải "TakeYourStreamChatBridge.zip" (liên kết ở trên) và giải nén vào bất kỳ đâu.
2. Chạy:
   * Windows: bấm đúp "start.bat".
   * Linux / macOS: chạy "./start.sh" trong terminal (nếu cần, chạy "chmod +x start.sh" một lần).
3. Trình khởi chạy kiểm tra Node.js, bật Bridge, in các địa chỉ và mở Dashboard ("http://127.0.0.1:8787" (http://127.0.0.1:8787)) trong trình duyệt.
4. Trong Dashboard nhập kênh, bật nền tảng, bấm Kết nối ("Cấu hình Bridge" (#cau-hinh)).
5. Trong Minecraft: "/connect ws://127.0.0.1:19131" ("chi tiết" (#ket-noi)).
6. Dừng bằng "Ctrl+C" trong cửa sổ (hoặc đóng cửa sổ).

Trên máy tính, các nền tảng không tự kết nối cho tới khi bạn bấm Kết nối (hoặc bật Tự kết nối các nền tảng đã bật khi Bridge khởi động trong cài đặt Dashboard).

---

<a id="termux"></a>

Termux (phương án dự phòng trên Android)

Dùng cách này nếu APK không chạy được trên điện thoại của bạn. Đây vẫn là Bridge đó, nhưng khởi động từ terminal.

1. Cài Termux (từ F-Droid hoặc trang GitHub Releases của Termux) và mở nó.
2. Cài Node.js và unzip: "pkg update && pkg install nodejs-lts unzip"
3. Cho Termux truy cập bộ nhớ (chạy một lần rồi cấp quyền): "termux-setup-storage"
4. Giải nén và chạy:
   cd ~
unzip ~/storage/downloads/TakeYourStreamChatBridge.zip
cd TakeYourStreamChatBridge
sh start-termux.sh
   ("start-termux.sh" kiểm tra Node.js 18+, giữ điện thoại không ngủ nếu có ứng dụng Termux:API, và bật Bridge với "--open".)
5. Mở "http://127.0.0.1:8787" (http://127.0.0.1:8787) trong trình duyệt của điện thoại và làm tiếp như phần bắt đầu nhanh. Trong Minecraft: "/connect ws://127.0.0.1:19131".

Cách Termux không bị thay đổi bởi phần việc APK và vẫn được hỗ trợ.

---

<a id="ket-noi"></a>

Kết nối Minecraft với Bridge

Yêu cầu của lệnh "/connect" của Minecraft (đây là tính năng của Bedrock, không phải của dự án này):

* Thế giới phải cho phép lệnh: bật cheat / quyền operator.
* Trong cài đặt Minecraft, vào Settings → General → WebSockets:
  * Enable WebSockets: ON.
  * Require Encrypted WebSockets: OFF (Bridge dùng "ws://" thường).
* Không chạy được từ command block.

Minecraft chạy ...| Lệnh
trên cùng thiết bị với Bridge| "/connect ws://127.0.0.1:19131"
trên thiết bị khác cùng Wi-Fi / mạng| "/connect ws://<địa chỉ thiết bị chạy Bridge>:19131" - ứng dụng (nút Sao chép lệnh LAN) và console / Dashboard của Bridge hiển thị địa chỉ này

* Kết nối chỉ kéo dài một phiên thế giới: sau khi thoát thế giới, hãy chạy "/connect" lại. "/closewebsocket" để ngắt kết nối.
* Cổng WebSocket của Bridge nhận thiết bị trong mạng nội bộ và không có mật khẩu: chỉ dùng trên mạng bạn tin cậy. (Dashboard thì khác: chỉ mở cho chính thiết bị đó, trừ khi bạn bật truy cập LAN - khi ấy cần mã truy cập.)
* Trên Windows, nếu "127.0.0.1" không được, hãy thử địa chỉ LAN của máy tính mà Bridge in ra. (Chưa kiểm chứng.)
* Không hỗ trợ: Bedrock Dedicated Server. Realms, iOS và console chưa được kiểm chứng.

Khi kết nối xong, console / ứng dụng của Bridge hiện Minecraft: đã kết nối, và trong game "/tysc:status" cho biết trạng thái liên kết.

---

<a id="addon"></a>

Add-on Minecraft

Take Your Stream Chat Link: Bedrock Edition là một Behavior Pack + Resource Pack (Script API). Cần Minecraft Bedrock 1.21.110 trở lên (add-on khai báo "@minecraft/server" 2.1.0 và "@minecraft/server-ui" 2.0.0, hai module này lần đầu xuất hiện ở phiên bản đó - lấy từ ghi chú phát hành API, chưa quan sát trong game).

Lấy ở đâu. Add-on (".mcaddon") không được phân phối qua GitHub Releases hay GitHub Actions và không nằm trong kho này. Hãy lấy ở kênh mà King Cat Uia chia sẻ.

Cài đặt. Mở tệp ".mcaddon" bằng Minecraft (nó nhập cả hai pack). Trong cài đặt thế giới, bật cả Behavior Pack và Resource Pack tên Take Your Stream Chat. Đây là tên hiển thị hiện tại của hai pack trong game. Add-on chỉ dùng các module script ổn định, nên không cần bật thử nghiệm Beta APIs (chưa kiểm chứng trong game). Sau đó vào thế giới, chạy "/connect" như trên rồi "/tysc:menu".

Lần đầu. Lần đầu mở menu bạn chọn ngôn ngữ (tiếng Việt / tiếng Anh); lựa chọn là theo từng người chơi và đổi được bất cứ lúc nào ("/tysc:lang vi" hoặc "/tysc:lang en", hoặc trong menu).

---

<a id="cau-hinh"></a>

Cấu hình Bridge

Trong Dashboard

* Nền tảng - mỗi nền tảng Twitch, YouTube, Kick, TikTok một thẻ: công tắc bật / tắt, ô nhập kênh, Kết nối / Ngắt và trạng thái (chưa kết nối, đang kết nối, đã kết nối, ngoại tuyến, lỗi). Bật tất cả / Dừng tất cả tác động lên mọi nền tảng đang bật.

* Nhập kênh (đường dẫn và dấu "@" sẽ được tự làm sạch):
  
  Nền tảng| Bạn có thể nhập
  Twitch| "tên", "#tên", "@tên" hoặc "twitch.tv/tên"
  YouTube| "@handle", liên kết hoặc id kênh, liên kết xem / live / "youtu.be", hoặc id video 11 ký tự (luồng phải đang phát trực tiếp)
  Kick| "tên" hoặc "kick.com/tên" (nếu lớp bảo vệ của Kick chặn việc tra cứu, thẻ sẽ có ô chatroom id)
  TikTok| "@tên" hoặc "tiktok.com/@tên" (người dùng phải đang live)

* TikTok có thêm hai công tắc - gift và follow - đều tắt mặc định.

* Tin nhắn thử - gửi một bình luận thử qua cả chuỗi (Dashboard -> Bridge -> Minecraft), để bạn kiểm tra mọi thứ mà không cần livestream.

* Xem trước chat trực tiếp có ảnh emote thật (emote Twitch, 7TV, Kick, TikTok, emoji YouTube), nhật ký, nút đổi ngôn ngữ.

* Cài đặt - tự kết nối các nền tảng đã bật khi khởi động, cho add-on điều khiển Bridge (kênh bảng điểm, thử nghiệm), độ dài tin nhắn tối đa (mặc định 200 ký tự), giới hạn tốc độ (mặc định 6 tin nhắn mỗi giây).

Mặc định Twitch được bật nhưng chưa có kênh, các nền tảng còn lại tắt; Bridge không bao giờ tự vào kênh của ai.

Tệp cấu hình

Cài đặt nền tảng được lưu trong "tysc-bridge.config.json" (máy tính / Termux: cạnh nơi bạn chạy Bridge, hoặc tệp chỉ định bằng "--config"; ứng dụng Android: bộ nhớ riêng - dùng Xuất / Nhập trong Cài đặt). Đó là JSON thuần với các khóa "lang", "minecraft" ("port", "host", "maxChars", "maxPerSecond", "controlPoll"), "web" ("port", "lan", "token"), "autostart" và "platforms" ("twitch", "youtube", "kick", "tiktok"; mỗi nền tảng có "enabled", "channel"; Kick có "chatroomId"; TikTok có "gifts", "follows"). Giá trị không hợp lệ sẽ được thay bằng mặc định.

Tùy chọn dòng lệnh (máy tính và Termux)

"node src/index.js [tùy chọn]" - các trình khởi chạy chuyển tiếp tùy chọn của bạn, ví dụ "start.sh --lan --token matkhau".

Tùy chọn| Ý nghĩa
"--port <n>"| Cổng WebSocket cho "/connect" (mặc định 19131)
"--web-port <n>"| Cổng Dashboard (mặc định 8787)
"--lan"| Cho thiết bị khác mở Dashboard (cần mã truy cập)
"--token <chữ>"| Mã truy cập cho "--lan" (tự tạo nếu để trống)
"--config <tệp>"| Tệp cấu hình (mặc định "./tysc-bridge.config.json")
"--lang vi|en"| Ngôn ngữ của console và của các câu trả lời của Bridge trong game
"--no-autostart"| Không tự kết nối các nền tảng khi khởi động
"--open"| Mở Dashboard trong trình duyệt khi Bridge chạy (các trình khởi chạy đã truyền sẵn)
"--demo"| Gửi tin nhắn demo được ghi nhãn rõ ràng (để thử kết nối mà không cần livestream)
"--verbose"| Ghi thêm nội dung chat và chi tiết giao thức
"--version", "--help"| Phiên bản / trợ giúp

Truy cập LAN và mã truy cập

Dashboard chỉ lắng nghe "127.0.0.1" (chính thiết bị đó). Với "--lan" - hoặc công tắc LAN trong Cài đặt của ứng dụng - thiết bị khác mở được tại "http://<địa chỉ thiết bị>:8787/?token=<mã>"; lúc đó luôn cần mã truy cập. Trong ứng dụng bạn cũng có thể đặt mã mà không bật LAN: mã giúp chặn các ứng dụng khác trên cùng điện thoại vào Dashboard.

---

<a id="trong-game"></a>

Dùng trong game

Mở menu bằng "/tysc:menu" (hoặc dùng vật phẩm Điều khiển Stream: "/tysc:remote"). Mọi thứ dùng biểu mẫu cảm ứng. Menu chính gồm: Trạng thái chat, Cài đặt nền tảng, Hiển thị, Bộ lọc, Lịch sử, Ngôn ngữ và Giới thiệu / Ghi công. Qua các menu này bạn có thể:

* xem trạng thái liên kết và từng nền tảng, kết nối / ngắt tất cả nền tảng, gửi tin nhắn thử, xóa các bình luận;
* bật / tắt từng nền tảng, đặt kênh và (TikTok) công tắc gift, follow;
* chọn bình luận 3D, HUD hoặc cả hai; vị trí (trước mặt hoặc xung quanh), thời gian tồn tại, thời gian rơi, số bình luận tối đa, tỉ lệ xuất hiện, độ rộng dòng và số dòng, cùng cấu hình hiệu năng cho máy yếu;
* lọc: danh sách từ khóa (kèm danh sách mặc định tùy chọn lấy từ mod gốc), luật biểu thức chính quy (có kiểm tra an toàn), người bị chặn, lọc theo vai trò từng nền tảng, tắt tiếng từng nền tảng, và âm báo (bản có sẵn, âm lượng);
* xem lịch sử theo trang: ghim, phát lại trong thế giới, chặn người dùng, xóa;
* đổi ngôn ngữ (tiếng Việt / tiếng Anh) và xem phần ghi công.

Với một bình luận: đánh vào nó để xóa (nếu click to remove đang bật), hoặc tương tác với nó (hay chĩa Điều khiển Stream vào nó) để mở menu bình luận: ghim / bỏ ghim (bình luận ghim không biến mất; tối đa 5), xóa, chặn người dùng, phát lại, tắt tiếng nền tảng.

Lệnh (ai cũng dùng được; riêng "/connect" cần cheat):

Lệnh| Tác dụng
"/tysc:menu"| mở menu chính
"/tysc:remote"| nhận vật phẩm Điều khiển Stream
"/tysc:start", "/tysc:stop"| kết nối / ngắt các nền tảng qua Bridge
"/tysc:status"| trạng thái liên kết và nền tảng
"/tysc:test <chữ>"| gửi một bình luận thử
"/tysc:clear"| xóa mọi bình luận đang nổi
"/tysc:lang <en|vi>"| đổi ngôn ngữ của bạn
"/tysc:banword <add|remove|list> [từ]"| quản lý bộ lọc từ khóa
"/tysc:blockuser <add|remove|list> [tên]"| quản lý người bị chặn
"/tysc:help"| liệt kê các lệnh

Lệnh trong chat gõ vào khung chat Minecraft khi đã kết nối (chúng đến Bridge qua WebSocket; Bridge trả lời trong game): "!tysc start", "!tysc stop", "!tysc status", "!tysc test <chữ>", "!tysc <twitch|youtube|kick|tiktok> <kênh>", "!tysc enable <nền tảng> on|off" (tiền tố "!stream" cũng dùng được). Add-on cũng có thể điều khiển Bridge qua kênh bảng điểm (thử nghiệm). Cả hai đều là tùy chọn: Dashboard luôn dùng được.

Nội dung stream (tên, tin nhắn) không bao giờ bị dịch; chỉ giao diện được dịch (tiếng Việt và tiếng Anh).

---

<a id="doi-chieu"></a>

Đối chiếu tính năng với mod Java

Comối** ([Cấu hình Bridge](#cau-hinh)).
5. Trong Minecraft: `/connect ws://127.0.0.1:19131` ([chi tiết](#ket-noi)).
6. Dừng bằng `Ctrl+C` trong cửa sổ (hoặc đóng cửa sổ).

Trên máy tính, các nền tảng **không** tự kết nối cho tới khi bạn bấm Kết nối (hoặc bật *Tự kết nối các nền tảng đã bật khi Bridge khởi động* trong cài đặt Dashboard).

---

<a id="termux"></a>
## Termux (phương án dự phòng trên Android)

Dùng cách này nếu APK không chạy được trên điện thoại của bạn. Đây vẫn là Bridge đó, nhưng khởi động từ terminal.

1. Cài **Termux** (từ F-Droid hoặc trang GitHub Releases của Termux) và mở nó.
2. Cài Node.js và unzip: `pkg update && pkg install nodejs-lts unzip`
3. Cho Termux truy cập bộ nhớ (chạy một lần rồi cấp quyền): `termux-setup-storage`
4. Giải nén và chạy:
   ```sh
   cd ~
   unzip ~/storage/downloads/TakeYourStreamChatBridge.zip
   cd TakeYourStreamChatBridge
   sh start-termux.sh
   ```
   (`start-termux.sh` kiểm tra Node.js 18+, giữ điện thoại không ngủ nếu có ứng dụng *Termux:API*, và bật Bridge với `--open`.)
5. Mở <http://127.0.0.1:8787> trong trình duyệt của điện thoại và làm tiếp như phần bắt đầu nhanh. Trong Minecraft: `/connect ws://127.0.0.1:19131`.

Cách Termux không bị thay đổi bởi phần việc APK và vẫn được hỗ trợ.

---

<a id="ket-noi"></a>
## Kết nối Minecraft với Bridge

Yêu cầu của lệnh `/connect` của Minecraft (đây là tính năng của Bedrock, không phải của dự án này):

* Thế giới phải cho phép lệnh: **bật cheat / quyền operator**.
* Trong cài đặt Minecraft, **Require Encrypted Websockets (Yêu cầu WebSocket mã hóa) phải TẮT** (Bridge dùng `ws://` thường).
* Không chạy được từ command block.

| Minecraft chạy ... | Lệnh |
|---|---|
| trên cùng thiết bị với Bridge | `/connect ws://127.0.0.1:19131` |
| trên thiết bị khác cùng Wi-Fi / mạng | `/connect ws://<địa chỉ thiết bị chạy Bridge>:19131` - ứng dụng (nút *Sao chép lệnh LAN*) và console / Dashboard của Bridge hiển thị địa chỉ này |

* Kết nối chỉ kéo dài một phiên thế giới: sau khi thoát thế giới, hãy chạy `/connect` lại. `/closewebsocket` để ngắt kết nối.
* Cổng WebSocket của Bridge nhận thiết bị trong mạng nội bộ và **không có mật khẩu**: chỉ dùng trên mạng bạn tin cậy. (*Dashboard* thì khác: chỉ mở cho chính thiết bị đó, trừ khi bạn bật truy cập LAN - khi ấy cần mã truy cập.)
* Trên Windows, nếu `127.0.0.1` không được, hãy thử địa chỉ LAN của máy tính mà Bridge in ra. *(Chưa kiểm chứng.)*
* **Không hỗ trợ:** Bedrock Dedicated Server. Realms, iOS và console **chưa được kiểm chứng**.

Khi kết nối xong, console / ứng dụng của Bridge hiện *Minecraft: đã kết nối*, và trong game `/tysc:status` cho biết trạng thái liên kết.

---

<a id="addon"></a>
## Add-on Minecraft

**Take Your Stream Chat: Bedrock Edition** là một Behavior Pack + Resource Pack (Script API). Cần **Minecraft Bedrock 1.21.110 trở lên** (add-on khai báo `@minecraft/server` 2.1.0 và `@minecraft/server-ui` 2.0.0, hai module này lần đầu xuất hiện ở phiên bản đó - lấy từ ghi chú phát hành API, **chưa** quan sát trong game).

**Lấy ở đâu.** Add-on (`.mcaddon`) **không được phân phối qua GitHub Releases hay GitHub Actions** và không nằm trong kho này. Hãy lấy ở kênh mà **King Cat Uia** chia sẻ.

**Cài đặt.** Mở tệp `.mcaddon` bằng Minecraft (nó nhập cả hai pack). Trong cài đặt thế giới, bật **cả** Behavior Pack và Resource Pack tên *Take Your Stream Chat*. Add-on chỉ dùng các module script ổn định, nên không cần bật thử nghiệm *Beta APIs* *(chưa kiểm chứng trong game)*. Sau đó vào thế giới, chạy `/connect` như trên rồi `/tysc:menu`.

**Lần đầu.** Lần đầu mở menu bạn chọn ngôn ngữ (tiếng Việt / tiếng Anh); lựa chọn là theo từng người chơi và đổi được bất cứ lúc nào (`/tysc:lang vi` hoặc `/tysc:lang en`, hoặc trong menu).

---

<a id="cau-hinh"></a>
## Cấu hình Bridge

### Trong Dashboard

* **Nền tảng** - mỗi nền tảng Twitch, YouTube, Kick, TikTok một thẻ: công tắc bật / tắt, ô nhập kênh, **Kết nối / Ngắt** và trạng thái (*chưa kết nối, đang kết nối, đã kết nối, ngoại tuyến, lỗi*). **Bật tất cả / Dừng tất cả** tác động lên mọi nền tảng đang bật.
* **Nhập kênh** (đường dẫn và dấu `@` sẽ được tự làm sạch):

  | Nền tảng | Bạn có thể nhập |
  |---|---|
  | Twitch | `tên`, `#tên`, `@tên` hoặc `twitch.tv/tên` |
  | YouTube | `@handle`, liên kết hoặc id kênh, liên kết xem / live / `youtu.be`, hoặc id video 11 ký tự (luồng phải đang phát trực tiếp) |
  | Kick | `tên` hoặc `kick.com/tên` (nếu lớp bảo vệ của Kick chặn việc tra cứu, thẻ sẽ có ô *chatroom id*) |
  | TikTok | `@tên` hoặc `tiktok.com/@tên` (người dùng phải đang live) |

* **TikTok** có thêm hai công tắc - **gift** và **follow** - đều **tắt mặc định**.
* **Tin nhắn thử** - gửi một bình luận thử qua cả chuỗi (Dashboard -> Bridge -> Minecraft), để bạn kiểm tra mọi thứ mà không cần livestream.
* **Xem trước chat trực tiếp** có ảnh emote thật (emote Twitch, 7TV, Kick, TikTok, emoji YouTube), **nhật ký**, nút đổi ngôn ngữ.
* **Cài đặt** - tự kết nối các nền tảng đã bật khi khởi động, cho add-on điều khiển Bridge (kênh bảng điểm, *thử nghiệm*), độ dài tin nhắn tối đa (mặc định 200 ký tự), giới hạn tốc độ (mặc định 6 tin nhắn mỗi giây).

Mặc định **Twitch được bật nhưng chưa có kênh**, các nền tảng còn lại tắt; Bridge không bao giờ tự vào kênh của ai.

### Tệp cấu hình

Cài đặt nền tảng được lưu trong `tysc-bridge.config.json` (máy tính / Termux: cạnh nơi bạn chạy Bridge, hoặc tệp chỉ định bằng `--config`; ứng dụng Android: bộ nhớ riêng - dùng **Xuất / Nhập** trong Cài đặt). Đó là JSON thuần với các khóa `lang`, `minecraft` (`port`, `host`, `maxChars`, `maxPerSecond`, `controlPoll`), `web` (`port`, `lan`, `token`), `autostart` và `platforms` (`twitch`, `youtube`, `kick`, `tiktok`; mỗi nền tảng có `enabled`, `channel`; Kick có `chatroomId`; TikTok có `gifts`, `follows`). Giá trị không hợp lệ sẽ được thay bằng mặc định.

### Tùy chọn dòng lệnh (máy tính và Termux)

`node src/index.js [tùy chọn]` - các trình khởi chạy chuyển tiếp tùy chọn của bạn, ví dụ `start.sh --lan --token matkhau`.

| Tùy chọn | Ý nghĩa |
|---|---|
| `--port <n>` | Cổng WebSocket cho `/connect` (mặc định **19131**) |
| `--web-port <n>` | Cổng Dashboard (mặc định **8787**) |
| `--lan` | Cho thiết bị khác mở Dashboard (**cần mã truy cập**) |
| `--token <chữ>` | Mã truy cập cho `--lan` (tự tạo nếu để trống) |
| `--config <tệp>` | Tệp cấu hình (mặc định `./tysc-bridge.config.json`) |
| `--lang vi\|en` | Ngôn ngữ của console và của các câu trả lời của Bridge trong game |
| `--no-autostart` | Không tự kết nối các nền tảng khi khởi động |
| `--open` | Mở Dashboard trong trình duyệt khi Bridge chạy (các trình khởi chạy đã truyền sẵn) |
| `--demo` | Gửi tin nhắn demo được ghi nhãn rõ ràng (để thử kết nối mà không cần livestream) |
| `--verbose` | Ghi thêm nội dung chat và chi tiết giao thức |
| `--version`, `--help` | Phiên bản / trợ giúp |

### Truy cập LAN và mã truy cập

Dashboard chỉ lắng nghe `127.0.0.1` (chính thiết bị đó). Với `--lan` - hoặc công tắc **LAN** trong Cài đặt của ứng dụng - thiết bị khác mở được tại `http://<địa chỉ thiết bị>:8787/?token=<mã>`; lúc đó luôn cần mã truy cập. Trong ứng dụng bạn cũng có thể đặt mã mà không bật LAN: mã giúp chặn các ứng dụng khác trên cùng điện thoại vào Dashboard.

---

<a id="trong-game"></a>
## Dùng trong game

Mở menu bằng `/tysc:menu` (hoặc dùng vật phẩm **Điều khiển Stream**: `/tysc:remote`). Mọi thứ dùng biểu mẫu cảm ứng. Menu chính gồm: **Trạng thái chat**, **Cài đặt nền tảng**, **Hiển thị**, **Bộ lọc**, **Lịch sử**, **Ngôn ngữ** và **Giới thiệu / Ghi công**. Qua các menu này bạn có thể:

* xem trạng thái liên kết và từng nền tảng, kết nối / ngắt tất cả nền tảng, gửi tin nhắn thử, xóa các bình luận;
* bật / tắt từng nền tảng, đặt kênh và (TikTok) công tắc gift, follow;
* chọn bình luận 3D, HUD hoặc cả hai; vị trí (trước mặt hoặc xung quanh), thời gian tồn tại, thời gian rơi, số bình luận tối đa, tỉ lệ xuất hiện, độ rộng dòng và số dòng, cùng cấu hình hiệu năng cho máy yếu;
* lọc: danh sách từ khóa (kèm danh sách mặc định tùy chọn lấy từ mod gốc), luật biểu thức chính quy (có kiểm tra an toàn), người bị chặn, lọc theo vai trò từng nền tảng, tắt tiếng từng nền tảng, và âm báo (bản có sẵn, âm lượng);
* xem **lịch sử** theo trang: ghim, phát lại trong thế giới, chặn người dùng, xóa;
* đổi ngôn ngữ (tiếng Việt / tiếng Anh) và xem phần ghi công.

**Với một bình luận:** đánh vào nó để xóa (nếu *click to remove* đang bật), hoặc tương tác với nó (hay chĩa Điều khiển Stream vào nó) để mở menu bình luận: ghim / bỏ ghim (bình luận ghim không biến mất; tối đa 5), xóa, chặn người dùng, phát lại, tắt tiếng nền tảng.

**Lệnh** (ai cũng dùng được; riêng `/connect` cần cheat):

| Lệnh | Tác dụng |
|---|---|
| `/tysc:menu` | mở menu chính |
| `/tysc:remote` | nhận vật phẩm Điều khiển Stream |
| `/tysc:start`, `/tysc:stop` | kết nối / ngắt các nền tảng qua Bridge |
| `/tysc:status` | trạng thái liên kết và nền tảng |
| `/tysc:test <chữ>` | gửi một bình luận thử |
| `/tysc:clear` | xóa mọi bình luận đang nổi |
| `/tysc:lang <en\|vi>` | đổi ngôn ngữ của bạn |
| `/tysc:banword <add\|remove\|list> [từ]` | quản lý bộ lọc từ khóa |
| `/tysc:blockuser <add\|remove\|list> [tên]` | quản lý người bị chặn |
| `/tysc:help` | liệt kê các lệnh |

**Lệnh trong chat** gõ vào khung chat Minecraft khi đã kết nối (chúng đến Bridge qua WebSocket; Bridge trả lời trong game): `!tysc start`, `!tysc stop`, `!tysc status`, `!tysc test <chữ>`, `!tysc <twitch|youtube|kick|tiktok> <kênh>`, `!tysc enable <nền tảng> on|off` (tiền tố `!stream` cũng dùng được). Add-on cũng có thể điều khiển Bridge qua kênh bảng điểm (*thử nghiệm*). Cả hai đều là tùy chọn: **Dashboard luôn dùng được**.

Nội dung stream (tên, tin nhắn) không bao giờ bị dịch; chỉ giao diện được dịch (tiếng Việt và tiếng Anh).

---

<a id="doi-chieu"></a>
## Đối chiếu tính năng với mod Java

*Complete (Hoàn chỉnh)* = đã làm đầy đủ và được test tự động trên bản mô phỏng. *Partial (Một phần)* = đã làm nhưng có giới hạn của Bedrock được ghi rõ hoặc chỉ gần giống bản gốc. *Unsupported (Không hỗ trợ)* = không thể làm trên Bedrock hoặc chưa làm (có nêu phương án thay thế). **Không trạng thái nào có nghĩa "đã kiểm chứng trong Minecraft thật"** - xem [Kiểm thử](#kiem-thu).

| Tính năng của mod Java | Trạng thái | Ghi chú ở bản Bedrock |
|---|---|---|
| Chat Twitch | **Complete** | Kết nối chat ẩn danh, chỉ đọc; emote Twitch và 7TV, huy hiệu |
| Chat YouTube Live | **Complete** | Dùng endpoint không chính thức (có thể đổi hoặc hỏng); chưa thử trực tiếp |
| Chat Kick | **Complete** | Không chính thức; việc tra cứu có thể bị chặn - khi đó dùng ô chatroom id; chưa thử trực tiếp |
| Chat TikTok LIVE | **Complete** | Không chính thức; chưa thử trực tiếp |
| Gift và follow của TikTok, công tắc riêng, tắt mặc định | **Complete** | Ở cả Bridge và add-on |
| Nhiều nền tảng cùng lúc, bật / kênh / kết nối / ngắt riêng từng nền tảng | **Complete** | Dashboard, menu trong game và lệnh chat |
| Bình luận 3D nổi (vị trí, thời gian, rơi, giới hạn, tỉ lệ xuất hiện, độ rộng và số dòng) | **Complete** | Thực thể tùy chỉnh dùng name tag làm chữ; hình dạng khác mod Java |
| Ghim, bỏ ghim, xóa, chặn người dùng, phát lại, tắt tiếng nền tảng; đánh để xóa | **Complete** | Menu cảm ứng và vật phẩm Điều khiển Stream |
| Chat HUD | **Partial** | Chỉ dùng action bar: không đặt ở góc màn hình; chưa kiểm chứng khi đang mở màn hình khác |
| Emote, emoji, huy hiệu vai trò | **Partial** | Có ảnh trong phần xem trước ở Dashboard; trong game tên emote là chữ đổi màu, emoji và huy hiệu là biểu tượng từ bảng glyph riêng (add-on không tải được ảnh từ internet) |
| Lịch sử tin nhắn | **Partial** | Theo trang, phát lại, ghim, chặn, xóa; **không giữ** khi tải lại thế giới (bình luận đã ghim thì có) |
| Bộ lọc từ khóa, danh sách mặc định của bản gốc, người bị chặn, lọc vai trò, tắt tiếng theo nền tảng, tỉ lệ xuất hiện | **Complete** | Bộ lọc từ khóa tự động tắt mặc định |
| Bộ lọc biểu thức chính quy | **Partial** | Mẫu được kiểm tra an toàn; mẫu quá dài hoặc có lượng từ lồng nhau bị từ chối |
| Âm báo | **Complete** | Âm thanh tự tạo cùng các bản có sẵn, âm lượng, theo từng nền tảng |
| Giao diện tiếng Việt và tiếng Anh, đổi trong menu và trong các ứng dụng | **Complete** | Các ngôn ngữ khác của mod Java chưa được dịch |
| Cỡ chữ tin nhắn, màu nền và viền, kéo thả tin nhắn ghim | **Unsupported** | Bedrock không có API; hãy dùng độ rộng dòng / số dòng, vị trí và thời gian tồn tại |
| Phím tắt (`]`, `[`), màn hình cấu hình Java, `/streamchat`, `/minestream` | **Unsupported** | Thay bằng menu, vật phẩm Điều khiển Stream và các lệnh `/tysc:` |
| Bedrock Dedicated Server | **Unsupported** | API mạng cần dùng còn ở dạng beta và chỉ cho máy chủ |
| Cấu hình hiệu năng cho máy yếu | **Complete** | Chưa đo trên thiết bị thật |

**Phần bản port này thêm vào (mod Java không có):** Bridge cùng Dashboard web, ứng dụng Android chạy Bridge, các trình khởi chạy Termux và máy tính, menu add-on hai ngôn ngữ.

---

<a id="kiem-thu"></a>
## Kiểm thử và tình trạng thực tế

Dưới đây là những gì thực sự đã làm. Không có gì khác được tuyên bố.

| Thành phần | Đã kiểm tra bằng cách nào | Kết quả | **Chưa** kiểm tra |
|---|---|---|---|
| Script của add-on | 68 bài test tự động chạy script thật trên bản **mô phỏng** `@minecraft/server` / `server-ui` (lệnh, menu hai ngôn ngữ, bình luận, ghim, bộ lọc, lịch sử, âm thanh, giao thức liên kết, kênh điều khiển, test ngẫu nhiên phần hiển thị); kiểm tra TypeScript với định nghĩa thật của `@minecraft/server` 2.1.0 / `server-ui` 2.0.0; `tools/validate.mjs` (manifest, UUID, tham chiếu, API bị cấm) | đạt | **Chưa kiểm thử trong Minecraft thật** (mọi phiên bản, mọi thiết bị): hình dạng, hiệu năng, menu cảm ứng, bắt tay `/connect`, kênh điều khiển, mức tối thiểu 1.21.110 |
| Bridge | 93 bài test ngoại tuyến trên Node.js 18.20.4 và 22 (cả với bảng Unicode mà môi trường Android cần): mẫu giao thức dùng chung với test add-on, máy chủ WebSocket Minecraft với client giả, API Dashboard, cấu hình, từng bộ kết nối nền tảng với khung mẫu đã ghi và máy chủ giả | đạt | YouTube, Kick, TikTok **chưa từng được kết nối thật**; Twitch: chỉ kết nối |
| Ứng dụng Android - build | GitHub Actions build cho `arm64-v8a` + `armeabi-v7a`; kiểm tra APK (thư viện native, chữ ký, tài nguyên) | build được | bản ARM **chưa từng được chạy** |
| Ứng dụng Android - chạy | cài và điều khiển qua giao diện cảm ứng trên hai **máy ảo** Android (Android 14 / API 34 và Android 10 / API 29, x86_64) với Minecraft **giả lập**: Khởi động / Dừng, Dashboard trong ứng dụng, tin nhắn thử, giao thức WebSocket, cài đặt được lưu, dịch vụ nền, kill tiến trình rồi tự khởi động lại, 20 giây chạy nền, màn hình giấy phép | 63/63 kiểm tra đạt trên cả hai | **Chưa có thiết bị thật.** Chưa có Minecraft thật. Chưa kiểm tra pin / Doze. Chưa điều khiển màn hình Cài đặt (cổng, LAN + mã, xuất / nhập / đặt lại) |
| Nền tảng trực tiếp | từ trong ứng dụng, trên cả hai máy ảo, Bridge đã kết nối tới máy chủ chat Twitch (trong 1 giây) | đã kết nối | **không nhận được tin nhắn chat nào** trong 30 giây thử; YouTube / Kick / TikTok chưa thử |
| Trình khởi chạy máy tính | kiểm tra định dạng; cùng mã Bridge chạy dưới Node.js 18 và 22 trên Linux trong các bài test | - | chưa chạy trên Windows hay macOS trong dự án này |
| Termux | trình khởi chạy không đổi; kiểm tra định dạng | - | chưa chạy trong Termux trong dự án này |

Các lần chạy "máy ảo" và nhật ký của chúng được công khai trong tab *Actions* của kho mã nguồn. Máy ảo **không phải** thiết bị thật: điện thoại thật khác ở CPU (ARM), bộ nhớ, cách quản lý pin và các thay đổi của nhà sản xuất đối với Android.

---

<a id="gioi-han"></a>
## Giới hạn đã biết

* Add-on chưa từng được thấy chạy trong Minecraft thật; hãy chuẩn bị gặp bất ngờ ở lần dùng đầu và báo lại giúp.
* Chat YouTube, Kick và TikTok dựa vào endpoint **không chính thức**, có thể đổi hoặc ngừng hoạt động bất cứ lúc nào; khi đó Bridge hiện trạng thái lỗi thay vì giả vờ chạy được. Điều khoản dịch vụ của họ áp dụng với bạn.
* Không hỗ trợ Bedrock Dedicated Server. Realms, iOS và console chưa được kiểm chứng.
* APK chứa Node.js không có ICU: chuẩn hóa Unicode (NFC) cho tên người dùng không được áp dụng trong ứng dụng Android, nên các tên chỉ khác nhau ở ký tự dựng sẵn / tổ hợp có thể bị bộ lọc nhìn khác so với trên máy tính.
* APK dành cho điện thoại chỉ chứa thư viện ARM (arm64-v8a và armeabi-v7a): không chạy trên thiết bị Android x86 / x86_64. Trên thiết bị dùng trang bộ nhớ 16 KB, Node.js tích hợp có thể không nạp được (ứng dụng sẽ báo và chỉ sang Termux).
* APK cài ngoài (sideload) và được ký bằng khóa phát triển công khai ([ở trên](#tai-ve)); không có trên Google Play.
* Mỗi lần `/connect` chỉ cho một phiên thế giới: hãy kết nối lại sau khi vào lại thế giới.
* Không nhiều hơn bộ tính năng của bản gốc: xem [bảng](#doi-chieu).

---

<a id="su-co"></a>
## Khắc phục sự cố

| Vấn đề | Thử |
|---|---|
| `/connect` thất bại | Bridge có đang **Đang chạy** không? Đã bật cheat chưa? *Require Encrypted Websockets* đã tắt chưa? Đúng địa chỉ và cổng (`19131`) chưa? Thiết bị khác có cùng Wi-Fi không? Tường lửa máy tính có thể hỏi cho phép Node.js - hãy cho phép trên mạng riêng. |
| Đã kết nối nhưng không thấy bình luận | Gửi **tin nhắn thử** từ Dashboard. Nếu nó hiện ra, lỗi nằm ở phía nền tảng (tên kênh, luồng chưa phát, nền tảng đang tắt). Nếu không, kiểm tra `/tysc:status` và các pack của add-on đã bật chưa. |
| Một nền tảng báo *lỗi* | YouTube / Kick / TikTok dùng endpoint không chính thức và có thể bị chặn hoặc thay đổi. Kiểm tra kênh đang phát và gõ đúng chính tả; với Kick thử ô chatroom id. |
| *Cổng đang được dùng* | Ứng dụng khác đang dùng 19131 hoặc 8787. Đổi cổng (Cài đặt trong ứng dụng, `--port` / `--web-port` trên máy tính) và dùng cổng mới trong `/connect`. |
| Ứng dụng dừng khi tắt màn hình | **Cài đặt pin** > cho phép dùng không hạn chế; giữ bật *Giữ CPU và Wi-Fi hoạt động*. |
| *Không khởi động được* / *liên tục dừng* | Mở nhật ký console ở cuối màn hình chính; nó hiện các dòng cuối. Nếu Node.js tích hợp không nạp được trên máy bạn, hãy dùng Termux. |
| Không cài được APK | Cho phép *cài ứng dụng không rõ nguồn* cho trình duyệt / trình quản lý tệp. Chữ ký khác với bản đã cài (chỉ xảy ra nếu dự án đổi khóa) thì phải gỡ bản cũ trước - hãy **xuất cấu hình** trước đó. |
| Dashboard đòi mã truy cập | Mở địa chỉ Bridge đã in (có `?token=...`), hoặc địa chỉ ứng dụng hiển thị. |
| Windows: Minecraft không dùng được `127.0.0.1` | Dùng địa chỉ LAN của máy tính mà Bridge in ra. *(Chưa kiểm chứng.)* |

---

<a id="build"></a>
## Build và test từ mã nguồn

Kho này chứa Bridge (`bridge/`), ứng dụng Android (`android/`), workflow CI và tài liệu. Mã nguồn add-on Minecraft **không** nằm trong kho này.

```sh
# Test của Bridge (Node.js 18+)
cd bridge && npm ci && npm test

# Chạy Bridge từ mã nguồn
node src/index.js --help
```

Ứng dụng Android được build bằng GitHub Actions (`.github/workflows/android.yml`: test Bridge trên Node.js 18.20.4 và 22, build cho ARM và x86_64, test trên máy ảo Android 14 và 10, và - khi gắn thẻ phiên bản - tạo Release gồm `TakeYourStreamChatBridge.apk`, `TakeYourStreamChatBridge.zip` và `SHA256SUMS.txt`; add-on không bao giờ được đính kèm). Kiến trúc, build cục bộ, ký ứng dụng và danh sách giới hạn đầy đủ: [android/README.md](https://github.com/kingcatuia/tysc/blob/main/android/README.md) (tiếng Anh). Ghi chú về Bridge và giao thức: [docs/ARCHITECTURE.md](https://github.com/kingcatuia/tysc/blob/main/docs/ARCHITECTURE.md). Lịch sử thay đổi: [CHANGELOG.md](https://github.com/kingcatuia/tysc/blob/main/CHANGELOG.md).

---

<a id="rieng-tu"></a>
## Riêng tư và an toàn

* Bridge đọc chat **công khai**, ẩn danh và chỉ đọc. Không tài khoản, không đăng nhập, không cookie của bạn, không khóa API, không thu thập dữ liệu. Chat chỉ nằm trong bộ nhớ (nhật ký console của ứng dụng có giới hạn dung lượng); chỉ cài đặt nền tảng của bạn được ghi vào tệp cấu hình.
* Nó chỉ nói chuyện với các dịch vụ chat (Twitch IRC, YouTube, Kick, TikTok) và các máy chủ emote / ảnh công khai (7TV và CDN của các nền tảng).
* Cổng WebSocket cho Minecraft không có mật khẩu (chỉ mạng nội bộ); Dashboard chỉ mở nội bộ trừ khi bạn bật LAN, và khi đó cần mã truy cập.
* Ứng dụng Android chỉ xin: internet, trạng thái mạng, dịch vụ nền, giữ thức (wake lock) và thông báo. Không xin bộ nhớ, vị trí, camera, micro hay danh bạ.

---

<a id="ghi-cong"></a>
## Ghi công và giấy phép

* **Tác giả bản gốc: ijustseen** - mod Java *Take Your Stream Chat* ([CurseForge](https://www.curseforge.com/minecraft/mc-mods/take-your-stream-chat), [Modrinth](https://modrinth.com/mod/take-your-stream-chat/), [GitHub](https://github.com/ijustseen/take-your-minestream)).
* **Người thực hiện bản port Bedrock: King Cat Uia** - bản port này, Bridge và ứng dụng Android.
* Dự án phát hành theo giấy phép **MIT** ([LICENSE](LICENSE)). Văn bản giấy phép của mod gốc được giữ nguyên trong [LICENSE-ORIGINAL-UPSTREAM.txt](LICENSE-ORIGINAL-UPSTREAM.txt); thông báo đầy đủ, phần mềm bên thứ ba (`ws`; Node.js bên trong APK) và lưu ý về nhãn hiệu nằm trong [NOTICE](NOTICE).
* Mã là bản triển khai mới cho Bedrock: không sao chép mã Java, texture, âm thanh, model hay bản dịch nào của mod gốc; mọi hình ảnh và âm thanh được tạo riêng cho dự án này; không dùng logo chính thức của nền tảng nào.
* Không chính thức: không liên kết với và không được bảo trợ bởi ijustseen, Mojang, Microsoft, Twitch, YouTube (Google), Kick hay TikTok (ByteDance).
