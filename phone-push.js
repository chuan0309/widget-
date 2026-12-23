// iPhone、iPad、Apple Watch 的電量：「捷徑」App（充電器接上／拔掉的自動化，或手動執行）直接通知這台電腦
// - 藍牙只會給電量數字，沒有「是不是在充電」；只能等電量變多才猜得到，所以會慢好幾分鐘
// - 捷徑的「充電器」自動化在接上的那一刻就會跑，發一個網址給電腦，電腦馬上知道
// - 沒插拔充電器時捷徑不會傳東西，離開家時也不會，光看「多久沒消息」分不出來；所以電腦每分鐘
//   自己看一下那個 IP 還在不在（probe），連續 10 次都不在才當作離開家，小組件上就拿掉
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

// 網址裡的 d=…；沒寫的是 iPhone（以前設定好的捷徑不用改）
const KINDS = {
  iphone: { name: "iPhone", re: /iphone/i },
  ipad: { name: "iPad", re: /ipad/i },
  watch: { name: "Apple Watch", re: /apple ?watch/i },
};
const MISS_MAX = 10;              // 連續幾次（一分鐘一次）找不到才算離開；iPhone 螢幕關著時偶爾會不回應
const HOUR = 3600e3;
const NO_PROBE_MS = 12 * HOUR;    // 從來沒找到過（例如路由器擋住）就沒辦法判斷，改成 12 小時沒回報才拿掉
const WATCH_CHARGE_MS = 2 * HOUR;  // 手錶是手動回報，拿下充電座時不會通知；兩小時一定充飽了，不再顯示充電中
const FORGET_MS = 14 * 24 * HOUR; // 兩個星期沒回報就忘掉這台

// probe(ip) → { alive, mac }；onReport(kind, state, chargerEvent)：收到回報；onPresence()：有裝置離開或回來了
function createPhonePush(settings, saveSettings, { onReport, onPresence, probe, log = () => {}, now = Date.now, loopbackOnly = false }) {
  const S = () => (settings.phonePush ||= { on: false, token: "" });
  // kind → { charging, level, at, ip, mac, ok }；ok＝這個 IP 曾經找到過。存起來，重開程式後不用等下次回報
  const saved = () => (S().devices ||= {});
  // 使用者按了「移除」的裝置：不顯示，之後捷徑再傳來也不理，直到按「加回來」
  const removed = () => (S().removed ||= {});
  const charging = (kind, st) => (kind === "watch" && now() - st.at > WATCH_CHARGE_MS ? false : st.charging);
  const misses = {}; // 重開程式後先當作不在，馬上去找，找到才顯示
  let server = null, status = "off", timer = null, ticking = false;
  const mdns = createMdns(log);

  const token = () => {
    if (!S().token) { S().token = crypto.randomBytes(9).toString("base64url"); saveSettings(); }
    return S().token;
  };

  function present(kind) {
    const st = saved()[kind];
    if (!S().on || !st) return false;
    const age = now() - st.at;
    if (kind === "watch" && age > NO_PROBE_MS) return false; // 手錶是手動回報的，太舊的電量沒有參考價值
    return st.ok ? (misses[kind] ?? MISS_MAX) < MISS_MAX : age < NO_PROBE_MS;
  }
  const shown = () => Object.keys(KINDS).filter(present).join();

  async function tick() {
    if (ticking || !S().on) return;
    ticking = true;
    try {
      const before = tick.shown ?? shown();
      await Promise.all(Object.entries(saved()).map(async ([kind, st]) => {
        if (now() - st.at > FORGET_MS) { delete saved()[kind]; saveSettings(); return; }
        const r = await probe(st.ip).catch(() => ({ alive: false }));
        if (saved()[kind] !== st) return; // 找的時候剛好又回報了，用新的
        // MAC 不一樣：手機走了，同一個 IP 被別台拿去用
        if (r.alive && !(st.mac && r.mac && st.mac !== r.mac)) {
          misses[kind] = 0;
          if (!st.ok || (r.mac && !st.mac)) { st.ok = true; st.mac ||= r.mac || null; saveSettings(); }
        } else misses[kind] = Math.min(MISS_MAX, (misses[kind] ?? MISS_MAX) + 1);
      }));
      const after = shown();
      tick.shown = after;
      if (after !== before) { log("phones at home", after || "none"); onPresence(); }
    } finally { ticking = false; }
  }

  function handle(req, res) {
    const send = (code, text) => { res.writeHead(code, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }); res.end(text); };
    let url;
    try { url = new URL(req.url, "http://x"); } catch { return send(400, "網址錯誤"); }
    const ip = String(req.socket.remoteAddress).replace(/^::ffff:/, "");
    if (!S().on || !isLan(ip)) return send(403, "no");
    if (url.pathname !== "/phone") return send(404, "?");
    const t = Buffer.from(url.searchParams.get("t") || "");
    const want = Buffer.from(token());
    if (t.length !== want.length || !crypto.timingSafeEqual(t, want)) return send(403, "密碼不對");
    const kind = (url.searchParams.get("d") || "iphone").toLowerCase();
    if (!Object.hasOwn(KINDS, kind)) return send(400, "不認識的裝置");
    if (removed()[kind]) return send(200, "這台已經從電腦上移除，要顯示的話到 Glass Widgets 按「加回來」");
    const old = saved()[kind];
    const c = url.searchParams.get("charging");
    // 電量：捷徑的「電池電量」可能是 63、63.0 或 0.63
    const raw = (url.searchParams.get("level") || "").trim().replace(",", ".");
    if ((!raw && c == null) || (raw && !/^\d+(?:\.\d+)?\s*%?$/.test(raw))) return send(400, "請附上電池電量");
    let level = raw ? parseFloat(raw) : old?.level ?? null;
    if (level > 100) return send(400, "電量超出範圍");
    if (level <= 1 && raw.includes(".") && !raw.includes("%")) level *= 100;
    const st = saved()[kind] = {
      charging: c == null ? (old ? charging(kind, old) : null) : /^(1|true|yes|on)$/i.test(c),
      level: level == null ? null : Math.round(level),
      at: now(), ip, mac: null, ok: old?.ip === ip && old.ok,
    };
    misses[kind] = 0;
    saveSettings();
    log("phone push", kind, st.charging, st.level);
    tick.shown = shown();
    onReport(kind, st, c != null);
    send(200, "ok");
    setTimeout(tick, 1500); // 趁它剛連上，先記住它在網路上的樣子
  }

  function start() {
    if (server) return;
    status = "starting";
    server = http.createServer(handle);
    server.on("error", (e) => { log("phone push error", e.code || e.message); status = e.code === "EADDRINUSE" ? "busy" : "error"; server = null; clearInterval(timer); });
    // 測試只在本機使用臨時埠，不佔用已安裝程式的埠，也不廣播 mDNS。
    server.listen(loopbackOnly ? 0 : PORT, loopbackOnly ? "127.0.0.1" : "0.0.0.0", () => {
      status = "on";
      log("phone push listening", server?.address()?.port);
    });
    if (!loopbackOnly) mdns.start();
    timer = setInterval(tick, 60000);
    setTimeout(tick, 3000);
  }
  function stop() { if (server) server.close(); server = null; status = "off"; mdns.stop(); clearInterval(timer); }

  function apply() { if (S().on) start(); else stop(); }

  return {
    apply, tick,
    setOn(on) { S().on = !!on; saveSettings(); apply(); onPresence(); },
    setRemoved(kind, on) {
      if (!Object.hasOwn(KINDS, kind)) return;
      if (on) { removed()[kind] = true; delete saved()[kind]; } else delete removed()[kind];
      tick.shown = shown();
      saveSettings();
      onPresence();
    },
    newToken() { S().token = ""; token(); },
    // 給管理程式看的：開了沒、每種裝置的網址和上次回報
    info() {
      const ips = lanAddresses();
      const host = loopbackOnly ? "127.0.0.1" : NAME;
      const port = server?.address()?.port ?? PORT;
      const devices = {};
      for (const kind of Object.keys(KINDS)) {
        const base = `http://${host}:${port}/phone?t=${token()}${kind === "iphone" ? "" : `&d=${kind}`}`;
        const st = saved()[kind];
        devices[kind] = {
          levelUrl: `${base}&level=`,
          plugUrl: `${base}&charging=1&level=`,
          unplugUrl: `${base}&charging=0&level=`,
          last: st ? { at: st.at, level: st.level, charging: charging(kind, st), present: present(kind) } : null,
          removed: !!removed()[kind],
        };
      }
      // 備用：找不到名字時，改用目前的 IP（換 Wi-Fi 後可能會變）
      return { on: !!S().on, status, ips, port, name: host, ipBase: ips[0] ? `http://${ips[0]}:${port}` : "", devices };
    },
    // 每台回報過的裝置。present：還在家；level、charging：最後一次回報的；
    // freshLevel：15 分鐘內的電量（比藍牙新）；freshCharging：12 小時內的充電狀態（拔掉時捷徑會再通知）
    list() {
      if (!S().on) return [];
      return Object.entries(saved()).map(([kind, st]) => {
        const age = now() - st.at;
        return {
          kind, ...KINDS[kind], present: present(kind), level: st.level, charging: charging(kind, st), at: st.at,
          freshLevel: age < 15 * 60e3 ? st.level : null,
          freshCharging: age < 12 * HOUR ? charging(kind, st) : null,
        };
      });
    },
  };
}

module.exports = { createPhonePush, KINDS };
