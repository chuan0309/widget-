// iPhone 充電即時通知：iPhone「捷徑」App 的自動化（充電器接上／拔掉）直接通知這台電腦
// - 藍牙只會給電量數字，沒有「是不是在充電」；只能等電量變多才猜得到，所以會慢好幾分鐘
// - 捷徑的「充電器」自動化在接上的那一刻就會跑，發一個網址給電腦，電腦馬上知道
// - 只接受同一個區域網路（家裡 Wi-Fi）來的、而且帶著正確密碼（token）的請求

const http = require("http");
const os = require("os");
const crypto = require("crypto");
const dgram = require("dgram");

const PORT = 47833;
// 網址用名字不用 IP：電腦換 Wi-Fi（例如同一台路由器的 2.4G、5G、MLO）IP 可能會變，名字不會
// iPhone 用 mDNS（跟 AirDrop、AirPlay 找裝置同一套）在網路上問「glass-widgets.local 在哪」，這裡回答目前的 IP
const NAME = "glass-widgets.local";
const MDNS = "224.0.0.251";
// 只接受區域網路來的連線（家裡 Wi-Fi、熱點）
const isLan = (ip) => /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|fe80:|f[cd])/i.test(String(ip).replace(/^::ffff:/, ""));

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === "IPv4" && !a.internal && isLan(a.address) && !a.address.startsWith("169.254.")) out.push(a.address);
  }
  // 家裡 Wi-Fi 常見的 192.168 排前面
  return out.sort((a, b) => (b.startsWith("192.168.") ? 1 : 0) - (a.startsWith("192.168.") ? 1 : 0));
}

// 這台電腦每張網卡的 IPv4 和網路遮罩（用來挑「跟問的人在同一個網路」的那個 IP）
function lanNets() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === "IPv4" && !a.internal && isLan(a.address) && !a.address.startsWith("169.254.")) out.push(a);
  }
  return out;
}
const ip4 = (s) => s.split(".").reduce((n, x) => (n << 8) + Number(x), 0) >>> 0;
const sameNet = (a, b, mask) => ((ip4(a) & ip4(mask)) >>> 0) === ((ip4(b) & ip4(mask)) >>> 0);

// 讀 DNS 封包裡的名字（mDNS 查詢不會用壓縮指標，遇到就當看不懂）
function readName(buf, off) {
  const parts = [];
  while (off < buf.length) {
    const len = buf[off];
    if (len === 0) return { name: parts.join("."), off: off + 1 };
    if (len > 63) return null;
    parts.push(buf.toString("utf8", off + 1, off + 1 + len));
    off += 1 + len;
  }
  return null;
}
const encName = (name) => Buffer.concat([...name.split(".").map((p) => Buffer.concat([Buffer.from([p.length]), Buffer.from(p)])), Buffer.from([0])]);

// 有人問 glass-widgets.local 的 A 紀錄（IPv4）嗎？
function asksForUs(buf) {
  if (buf.length < 12 || buf[2] & 0x80) return null; // 不是查詢
  const qd = buf.readUInt16BE(4);
  let off = 12;
  for (let i = 0; i < qd; i++) {
    const start = off;
    const r = readName(buf, off);
    if (!r || r.off + 4 > buf.length) return null;
    const type = buf.readUInt16BE(r.off);
    off = r.off + 4;
    if (r.name.toLowerCase() === NAME && (type === 1 || type === 255)) return { end: off, qStart: start };
  }
  return null;
}
function answer(ip, { id = 0, question = null } = {}) {
  const head = Buffer.alloc(12);
  head.writeUInt16BE(id, 0);
  head.writeUInt16BE(0x8400, 2); // 回應＋權威
  head.writeUInt16BE(question ? 1 : 0, 4);
  head.writeUInt16BE(1, 6);
  const rr = Buffer.alloc(10);
  rr.writeUInt16BE(1, 0); // A
  rr.writeUInt16BE(question ? 1 : 0x8001, 2); // IN（mDNS 加上「以這個為準」）
  rr.writeUInt32BE(120, 4); // 2 分鐘
  rr.writeUInt16BE(4, 8);
  return Buffer.concat([head, question || Buffer.alloc(0), encName(NAME), rr, Buffer.from(ip.split(".").map(Number))]);
}

function createMdns(log) {
  let sock = null, timer = null;
  const joined = new Set();
  const join = () => {
    for (const a of lanNets()) {
      if (joined.has(a.address)) continue;
      try { sock.addMembership(MDNS, a.address); joined.add(a.address); } catch {}
    }
  };
  return {
    start() {
      if (sock) return;
      sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
      sock.on("error", (e) => { log("mdns error", e.code || e.message); this.stop(); });
      sock.on("message", (buf, from) => {
        const q = asksForUs(buf);
        if (!q) return;
        const nets = lanNets();
        const me = nets.find((a) => sameNet(a.address, from.address, a.netmask)) || nets[0];
        if (!me) return;
        if (from.port !== 5353) {
          // 一般的 DNS 查詢方式（從別的埠問）：直接回給它，附上原本的問題
          sock.send(answer(me.address, { id: buf.readUInt16BE(0), question: buf.subarray(q.qStart, q.end) }), from.port, from.address);
          return;
        }
        const pkt = answer(me.address);
        try { sock.setMulticastInterface(me.address); } catch {}
        sock.send(pkt, 5353, MDNS);
        sock.send(pkt, 5353, from.address); // 有些手機只聽直接回給它的
      });
      sock.bind(5353, () => {
        try { sock.setMulticastTTL(255); sock.setMulticastLoopback(true); } catch {}
        join();
        log("mdns listening", NAME, [...joined]);
      });
      timer = setInterval(() => { if (sock) join(); }, 30000); // 換 Wi-Fi 後重新加入
    },
    stop() {
      clearInterval(timer);
      try { sock?.close(); } catch {}
      sock = null;
      joined.clear();
    },
  };
}

function createPhonePush(settings, saveSettings, onUpdate, log = () => {}) {
  const S = () => (settings.phonePush ||= { on: false, token: "" });
  let server = null, state = null, status = "off";
  const mdns = createMdns(log);

  const token = () => {
    if (!S().token) { S().token = crypto.randomBytes(9).toString("base64url"); saveSettings(); }
    return S().token;
  };

  function handle(req, res) {
    const url = new URL(req.url, "http://x");
    const send = (code, text) => { res.writeHead(code, { "Content-Type": "text/plain; charset=utf-8" }); res.end(text); };
    if (!isLan(req.socket.remoteAddress)) return send(403, "no");
    if (url.pathname !== "/phone") return send(404, "?");
    const t = url.searchParams.get("t") || "";
    const want = token();
    if (t.length !== want.length || !crypto.timingSafeEqual(Buffer.from(t), Buffer.from(want))) return send(403, "密碼不對");
    const c = url.searchParams.get("charging");
    // 電量：捷徑的「電池電量」可能是 63、63.0 或 0.63
    let level = Number(String(url.searchParams.get("level") || "").replace(/[^\d.]/g, ""));
    if (Number.isFinite(level) && level > 0 && level <= 1 && String(url.searchParams.get("level")).includes(".")) level *= 100;
    state = {
      charging: c == null ? state?.charging ?? null : /^(1|true|yes|on)$/i.test(c),
      level: Number.isFinite(level) && level > 0 && level <= 100 ? Math.round(level) : state?.level ?? null,
      at: Date.now(),
    };
    log("phone push", state.charging, state.level);
    onUpdate(state);
    send(200, "ok");
  }

  function start() {
    if (server) return;
    status = "starting";
    server = http.createServer(handle);
    server.on("error", (e) => { log("phone push error", e.code || e.message); status = e.code === "EADDRINUSE" ? "busy" : "error"; server = null; });
    server.listen(PORT, "0.0.0.0", () => { status = "on"; log("phone push listening", PORT); });
    mdns.start();
  }
  function stop() { if (server) server.close(); server = null; status = "off"; mdns.stop(); }

  function apply() { if (S().on) start(); else stop(); }

  return {
    apply,
    setOn(on) { S().on = !!on; saveSettings(); apply(); },
    newToken() { S().token = ""; token(); },
    // 給管理程式看的：開了沒、網址
    info() {
      const ips = lanAddresses();
      const base = `http://${NAME}:${PORT}/phone?t=${token()}`;
      // 備用：iPhone 找不到名字時，改用目前的 IP（換 Wi-Fi 後可能會變）
      return { on: !!S().on, status, ips, port: PORT, plugUrl: `${base}&charging=1&level=`, unplugUrl: `${base}&charging=0&level=`,
        name: NAME, ipBase: ips[0] ? `http://${ips[0]}:${PORT}` : "", last: state };
    },
    // 捷徑傳來的狀態：充電狀態 12 小時內有效（拔掉時捷徑會再通知），電量 15 分鐘內比藍牙新
    current() {
      if (!state) return null;
      const age = Date.now() - state.at;
      return {
        charging: age < 12 * 3600e3 ? state.charging : null,
        level: age < 15 * 60e3 ? state.level : null,
      };
    },
  };
}

module.exports = { createPhonePush };
