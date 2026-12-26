// 跟 Hue Bridge 連線（只管連線，不管燈）
// - 走 HTTPS，金鑰不會在家裡網路上用明文傳
// - Bridge 的憑證是 Philips 自己簽的，Windows 不認得。所以第一次連上時記住這張憑證的指紋，之後每次連線
//   先對指紋，不一樣就不連，「還沒」把金鑰送出去。別的裝置冒充 Bridge 也騙不到金鑰
// - 第一代（圓形）Bridge 沒有 HTTPS，才改用 HTTP；記過指紋的 Bridge 永遠不會退回 HTTP

const http = require("http");
const https = require("https");
const tls = require("tls");

const TIMEOUT = 5000;
// Bridge 很小台，一次問太多、太快會回「太忙」（429／503，內容是網頁不是 JSON）。
// 所以同時最多 3 個請求，其他的排隊；太忙就等一下再試
// （Agent 的 maxSockets 不能用：連線要等憑證核對完才算數，剛開始會一次全部衝進去）
const AT_ONCE = 3;
const BUSY_WAIT = [250, 500, 1000];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class BridgeChanged extends Error {
  constructor() { super("這台 Hue Bridge 跟之前配對的不一樣。Bridge 重設過的話，請到設定解除配對，再配對一次"); this.bridgeChanged = true; }
}

// getPin()：之前記住的指紋（沒有就是空的）；setPin(指紋)：第一次連上時記下來
// port、plainPort 只有測試會改
function createBridge({ getPin, setPin, port = 443, plainPort = 80 }) {
  class PinnedAgent extends https.Agent {
    createConnection(options, done) {
      const s = tls.connect({ host: options.host, port: options.port, rejectUnauthorized: false });
      const settle = () => { s.setTimeout(0); s.off("error", fail).off("timeout", late); };
      const fail = (e) => { settle(); s.on("error", () => {}); s.destroy(); done(e); };
      const late = () => fail(new Error("timeout"));
      s.setTimeout(TIMEOUT).on("error", fail).on("timeout", late);
      s.once("secureConnect", () => {
        const got = s.getPeerCertificate().fingerprint256, pin = getPin();
        if (!got || (pin && pin !== got)) return fail(new BridgeChanged());
        if (!pin) setPin(got);
        settle();
        done(null, s);
      });
    }
  }
  const agent = new PinnedAgent({ keepAlive: true, maxFreeSockets: AT_ONCE });

  function send(mod, options, body, onResponse) {
    return new Promise((resolve, reject) => {
      const req = mod.request(options, (res) => onResponse(res, resolve, reject));
      req.on("timeout", () => req.destroy(new Error("timeout")));
      req.on("error", (e) => reject(Object.assign(e, { reused: req.reusedSocket })));
      req.end(body);
    });
  }
  const readAll = (res, resolve, reject) => {
    let text = "";
    res.setEncoding("utf8");
    res.on("data", (c) => (text += c));
    res.on("end", () => resolve({ status: res.statusCode, text }));
    res.on("error", reject);
  };

  let running = 0;
  const line = [];
  const next = () => { while (running < AT_ONCE && line.length) { running++; line.shift()(); } };
  // 使用者按的（PUT）排最前面，不用等讀取
  function request(ip, path, options = {}) {
    return new Promise((resolve, reject) => {
      const go = () => talk(ip, path, options).then(resolve, reject).finally(() => { running--; next(); });
      if (options.method === "PUT") line.unshift(go); else line.push(go);
      next();
    });
  }
  // → { status, data }；回應不是 JSON 就丟錯誤
  async function talk(ip, path, { method = "GET", body, key }) {
    const data = body ? JSON.stringify(body) : undefined;
    const options = {
      host: ip, path, method, timeout: TIMEOUT,
      headers: { ...(key ? { "hue-application-key": key } : {}), ...(data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {}) },
    };
    const secure = () => send(https, { ...options, port, agent }, data, readAll);
    const once = () => secure().catch((e) => {
      if (e.reused && e.code === "ECONNRESET") return secure(); // 留著重用的連線剛好被 Bridge 關掉：重連一次
      if (e.code === "ECONNREFUSED" && !getPin()) return send(http, { ...options, port: plainPort }, data, readAll);
      throw e;
    });
    let r = await once();
    for (const wait of BUSY_WAIT) {
      if (r.status !== 429 && r.status !== 503) break;
      await sleep(wait);
      r = await once();
    }
    if (r.status === 429 || r.status === 503) throw Object.assign(new Error("busy " + r.status), { busy: true });
    return { status: r.status, data: JSON.parse(r.text) };
  }

  // 一直開著的事件連線。回傳 { close }
  function events(ip, key, { onOpen, onEvent, onEnd }) {
    let over = false;
    const end = () => { if (!over) { over = true; onEnd(); } };
    const req = https.request({ host: ip, port, agent, path: "/eventstream/clip/v2", headers: { "hue-application-key": key, Accept: "text/event-stream" } }, (res) => {
      if (res.statusCode !== 200) { req.destroy(); return end(); }
      res.socket.setKeepAlive(true, 30000); // 電腦睡著、Bridge 斷電時才會發現連線已經死了
      onOpen();
      res.setEncoding("utf8");
      res.on("data", (chunk) => { if (/\bdata:/.test(chunk)) onEvent(); });
      res.on("close", end);
      res.on("error", end);
    });
    req.on("error", end);
    req.end();
    return { close() { over = true; req.destroy(); } };
  }

  return { request, events, close: () => agent.destroy() };
}

module.exports = { createBridge };
