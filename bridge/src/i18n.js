// Console / CLI / in-game reply strings of the Bridge (Vietnamese + English, identical key sets).
// Stream content (chat text, names, channels) is never translated. The dashboard has its own table inside web/index.html.

/** @type {Record<string, Record<string, string>>} */
export const TABLES = {
  en: {
    'app.name': 'Take Your Stream Chat Bridge',
    'app.tagline': 'Brings live-stream chat (Twitch, YouTube, Kick, TikTok) into Minecraft Bedrock',
    'credits.original': 'Original Mod Author: ijustseen',
    'credits.port': 'Bedrock Port Developer: King Cat Uia',

    'cli.help': [
      'Usage: node src/index.js [options]',
      '',
      'Options:',
      '  --port <n>          Port for the Minecraft /connect WebSocket (default 19131)',
      '  --web-port <n>      Port of the dashboard (default 8787)',
      '  --lan               Let other devices on your network open the dashboard (requires a token)',
      '  --token <text>      Access token for --lan (generated when omitted)',
      '  --config <file>     Config file (default ./tysc-bridge.config.json)',
      '  --lang vi|en        Language of this console and of the in-game replies',
      '  --no-autostart      Do not connect platforms automatically at start',
      '  --open              Open the dashboard in your browser when the Bridge has started',
      '  --demo              Send clearly labelled demo messages (to test the link without a stream)',
      '  --verbose           Also log chat text and protocol details',
      '  --version           Print the version',
      '  --help              Show this help',
    ].join('\n'),
    'cli.unknown': 'Unknown option: %s (use --help)',
    'cli.missing': 'Option %s needs a value',
    'cli.bad_value': 'Invalid value for %s: %s',
    'cli.lan_token_generated': 'No --token given: a random token was generated for this run.',

    'start.node_old': 'Node.js 18 or newer is required (found %s).',
    'start.config': 'Config file: %s',
    'start.config_bad': 'Config file could not be read (%s). A backup was saved as %s and defaults are used.',
    'start.dashboard': 'Dashboard: %s',
    'start.dashboard_lan': 'Dashboard on your network: %s',
    'start.token': 'LAN access token: %s',
    'start.connect': 'In Minecraft (cheats ON) type:  /connect %s',
    'start.connect_hint': 'Use the IP address of the device that runs this Bridge. "Require Encrypted Websockets" must be OFF.',
    'start.waiting': 'Waiting for Minecraft on ws://%s:%s ...',
    'start.autostart': 'Auto-start: connecting the enabled platforms ...',
    'start.idle': 'Nothing is connected yet. Open the dashboard, enter your channel and press Start.',
    'start.demo': 'Demo mode: labelled demo messages are sent every few seconds.',
    'start.ready': 'Ready. Press Ctrl+C to stop.',
    'stop.bye': 'Stopping ...',
    'err.port_in_use': 'Port %s is already in use (is another Bridge running?). Choose another with %s.',
    'err.listen': 'Could not listen on %s: %s',
    'err.fatal': 'Fatal error: %s',

    'mc.open': 'Minecraft connected from %s',
    'mc.close': 'Minecraft disconnected (%s)',
    'mc.cmd_error': 'Minecraft rejected a command: %s',
    'mc.cmd_hint': 'Tip: the player that used /connect needs cheats / operator permission.',
    'mc.control_ok': 'The in-game control channel works (add-on to Bridge).',
    'mc.queue_drop': 'Minecraft is slower than the chat: %s message(s) skipped.',

    'pf.starting': 'Connecting %s (%s) ...',
    'pf.connected': '%s connected (%s)',
    'pf.state': '%s: %s',
    'pf.stopped': '%s stopped',
    'pf.need_channel': '%s has no channel configured',
    'pf.disabled': '%s is disabled',
    'pf.rate': '%s: chat is faster than the limit, %s message(s) skipped.',

    'state.idle': 'idle',
    'state.connecting': 'connecting',
    'state.connected': 'connected',
    'state.offline': 'offline',
    'state.error': 'error',
    'state.disabled': 'disabled',

    'code.not_live': 'The channel is not live',
    'code.no_live_room': 'No live room found',
    'code.no_live_chat': 'This stream has no live chat',
    'code.user_not_found': 'Channel not found',
    'code.blocked': 'The platform blocked the request',
    'code.network': 'Network problem',
    'code.bad_config': 'Check the channel name',
    'code.connect': 'Could not connect',
    'code.generic': 'Unexpected error',

    'reply.started': 'Started: %s',
    'reply.stopped': 'Stopped: %s',
    'reply.nothing': 'Nothing to start: enable a platform and enter a channel first.',
    'reply.status': '%s: %s %s',
    'reply.test': 'Test message sent.',
    'reply.set': '%s is now set to %s',
    'reply.enabled': '%s enabled: %s',
    'reply.bad': 'Unknown command. Try: !tysc status | start | stop | test <text> | twitch <channel> | enable <platform> on|off',
    'reply.hello': 'Bridge %s is running.',
  },
  vi: {
    'app.name': 'Take Your Stream Chat Bridge',
    'app.tagline': 'Đưa chat livestream (Twitch, YouTube, Kick, TikTok) vào Minecraft Bedrock',
    'credits.original': 'Tác giả bản gốc: ijustseen',
    'credits.port': 'Người thực hiện bản port Bedrock: King Cat Uia',

    'cli.help': [
      'Cách dùng: node src/index.js [tùy chọn]',
      '',
      'Tùy chọn:',
      '  --port <n>          Cổng WebSocket cho lệnh /connect của Minecraft (mặc định 19131)',
      '  --web-port <n>      Cổng của trang điều khiển (mặc định 8787)',
      '  --lan               Cho phép thiết bị khác trong mạng mở trang điều khiển (cần mã truy cập)',
      '  --token <chuỗi>     Mã truy cập cho --lan (tự tạo nếu bỏ trống)',
      '  --config <tệp>      Tệp cấu hình (mặc định ./tysc-bridge.config.json)',
      '  --lang vi|en        Ngôn ngữ của cửa sổ này và của tin trả lời trong game',
      '  --no-autostart      Không tự kết nối các nền tảng khi khởi động',
      '  --open              Tự mở trang điều khiển trong trình duyệt khi Bridge đã chạy',
      '  --demo              Gửi tin demo có gắn nhãn rõ ràng (để thử kết nối mà không cần livestream)',
      '  --verbose           Ghi thêm nội dung chat và chi tiết giao thức vào nhật ký',
      '  --version           In số phiên bản',
      '  --help              Hiện trợ giúp này',
    ].join('\n'),
    'cli.unknown': 'Tùy chọn không hợp lệ: %s (dùng --help)',
    'cli.missing': 'Tùy chọn %s cần một giá trị',
    'cli.bad_value': 'Giá trị không hợp lệ cho %s: %s',
    'cli.lan_token_generated': 'Không có --token: đã tạo ngẫu nhiên một mã cho lần chạy này.',

    'start.node_old': 'Cần Node.js 18 trở lên (đang là %s).',
    'start.config': 'Tệp cấu hình: %s',
    'start.config_bad': 'Không đọc được tệp cấu hình (%s). Đã lưu bản sao là %s và dùng cấu hình mặc định.',
    'start.dashboard': 'Trang điều khiển: %s',
    'start.dashboard_lan': 'Trang điều khiển trong mạng của bạn: %s',
    'start.token': 'Mã truy cập mạng LAN: %s',
    'start.connect': 'Trong Minecraft (bật cheat) hãy gõ:  /connect %s',
    'start.connect_hint': 'Dùng địa chỉ IP của thiết bị đang chạy Bridge. Phải TẮT "Require Encrypted Websockets".',
    'start.waiting': 'Đang chờ Minecraft tại ws://%s:%s ...',
    'start.autostart': 'Tự động bật: đang kết nối các nền tảng đã bật ...',
    'start.idle': 'Chưa kết nối gì cả. Hãy mở trang điều khiển, nhập kênh của bạn rồi bấm Bắt đầu.',
    'start.demo': 'Chế độ demo: cứ vài giây gửi một tin demo có gắn nhãn.',
    'start.ready': 'Sẵn sàng. Nhấn Ctrl+C để dừng.',
    'stop.bye': 'Đang dừng ...',
    'err.port_in_use': 'Cổng %s đang được dùng (có Bridge khác đang chạy?). Hãy chọn cổng khác bằng %s.',
    'err.listen': 'Không mở được cổng %s: %s',
    'err.fatal': 'Lỗi nghiêm trọng: %s',

    'mc.open': 'Minecraft đã kết nối từ %s',
    'mc.close': 'Minecraft đã ngắt kết nối (%s)',
    'mc.cmd_error': 'Minecraft từ chối một lệnh: %s',
    'mc.cmd_hint': 'Gợi ý: người chơi dùng /connect cần bật cheat / có quyền operator.',
    'mc.control_ok': 'Kênh điều khiển trong game hoạt động (add-on gửi tới Bridge).',
    'mc.queue_drop': 'Minecraft nhận chậm hơn chat: đã bỏ qua %s tin.',

    'pf.starting': 'Đang kết nối %s (%s) ...',
    'pf.connected': '%s đã kết nối (%s)',
    'pf.state': '%s: %s',
    'pf.stopped': 'Đã dừng %s',
    'pf.need_channel': '%s chưa có tên kênh',
    'pf.disabled': '%s đang tắt',
    'pf.rate': '%s: chat nhanh hơn giới hạn, đã bỏ qua %s tin.',

    'state.idle': 'chờ',
    'state.connecting': 'đang kết nối',
    'state.connected': 'đã kết nối',
    'state.offline': 'ngoại tuyến',
    'state.error': 'lỗi',
    'state.disabled': 'đã tắt',

    'code.not_live': 'Kênh chưa phát trực tiếp',
    'code.no_live_room': 'Không tìm thấy phòng live',
    'code.no_live_chat': 'Buổi phát này không có chat trực tiếp',
    'code.user_not_found': 'Không tìm thấy kênh',
    'code.blocked': 'Nền tảng đã chặn yêu cầu',
    'code.network': 'Lỗi mạng',
    'code.bad_config': 'Hãy kiểm tra tên kênh',
    'code.connect': 'Không kết nối được',
    'code.generic': 'Lỗi không xác định',

    'reply.started': 'Đã bật: %s',
    'reply.stopped': 'Đã dừng: %s',
    'reply.nothing': 'Không có gì để bật: hãy bật một nền tảng và nhập tên kênh trước.',
    'reply.status': '%s: %s %s',
    'reply.test': 'Đã gửi tin thử.',
    'reply.set': '%s đã được đặt thành %s',
    'reply.enabled': '%s đã bật: %s',
    'reply.bad': 'Lệnh không hợp lệ. Thử: !tysc status | start | stop | test <nội dung> | twitch <kênh> | enable <nền tảng> on|off',
    'reply.hello': 'Bridge %s đang chạy.',
  },
};

export const LANGS = Object.keys(TABLES);

/** @param {unknown} lang */
export function normaliseLang(lang) {
  return lang === 'en' ? 'en' : 'vi';
}

/**
 * Translates a key and fills %s placeholders in order.
 * @param {string} lang
 * @param {string} key
 * @param {...unknown} args
 */
export function t(lang, key, ...args) {
  const table = TABLES[normaliseLang(lang)];
  let s = table[key] ?? TABLES.en[key] ?? key;
  let i = 0;
  s = s.replace(/%s/g, () => String(args[i++] ?? ''));
  return s;
}

/** Console language from the environment when nothing is configured. @param {Record<string,string|undefined>} [env] */
export function guessLang(env = process.env) {
  const v = String(env.LC_ALL || env.LC_MESSAGES || env.LANG || env.LANGUAGE || '').toLowerCase();
  return v.startsWith('en') ? 'en' : 'vi';
}
