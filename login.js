// 三個帳號登入（Google、Spotify、Pinterest）共用的部分：
//   - 金鑰、token 用 Windows 加密（DPAPI，透過 safeStorage）存起來
//   - 打開瀏覽器登入，用一個只聽本機的小伺服器接住結果

const { shell, safeStorage } = require("electron");
const http = require("http");
const crypto = require("crypto");

const LOGIN_TIMEOUT = 5 * 60 * 1000;

const seal = (t) => (!t ? "" : safeStorage.isEncryptionAvailable()
  ? "enc:" + safeStorage.encryptString(t).toString("base64") : t);
const unseal = (t) => {
  if (!t?.startsWith("enc:")) return t || "";
  try { return safeStorage.decryptString(Buffer.from(t.slice(4), "base64")); } catch { return ""; }
};

class LoginExpired extends Error {
  constructor(who) { super(`${who} 登入過期了，請重新登入`); this.loginExpired = true; }
}

// PKCE：就算別的程式攔到登入代碼，沒有 verifier 也換不到 token
function pkce() {
  const verifier = crypto.randomBytes(48).toString("base64url");
  return { verifier, challenge: crypto.createHash("sha256").update(verifier).digest("base64url") };
}

// 開瀏覽器登入。回傳 { start(options), cancel(原因) }，同時間只會有一個登入在等
//   port、path、hosts：小伺服器聽哪裡（port 0＝隨機）；host：導回的網址用的名字
//   authUrl(redirect, state)：登入頁網址；exchange(code, redirect)：拿代碼換 token，回傳要給畫面的資料
//   denied(params)：使用者沒同意時的說明；done：成功時網頁上的字；background：網頁背景
function createLogin() {
  let pending = null;
  function start({ port = 0, path = "/", host = "127.0.0.1", hosts = ["127.0.0.1"], authUrl, exchange, denied = () => "你沒有允許存取。", done, background }) {
    pending?.("已經重新開始登入");
    const state = crypto.randomBytes(16).toString("base64url");
    return new Promise((resolve) => {
      const servers = [];
      let finished = false, busy = false, failed = 0, redirect = "";
      const finish = (result) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        for (const s of servers) s.close();
        if (pending === cancel) pending = null;
        resolve(result);
      };
      const cancel = (why) => finish({ error: why });
      const timer = setTimeout(cancel, LOGIN_TIMEOUT, "等太久了，請再按一次登入");
      pending = cancel;

      const handler = async (req, res) => {
        let url;
        try { url = new URL(req.url, "http://localhost"); } catch { res.writeHead(400).end(); return; } // 亂打的網址
        if (url.pathname !== path) { res.writeHead(404).end(); return; }
        const reply = (ok, text) => {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", Connection: "close" });
          res.end(resultPage(ok, text, background));
        };
        if (url.searchParams.get("state") !== state) return reply(false, "登入驗證失敗，請回到 Glass Widgets 重新登入。");
        const code = url.searchParams.get("code");
        if (!code) {
          const why = denied(url.searchParams);
          reply(false, why);
          return finish({ error: why });
        }
        if (busy) return reply(true, "正在登入，請回到 Glass Widgets。"); // 瀏覽器重複載入：代碼只能用一次
        busy = true;
        try {
          const result = await exchange(code, redirect);
          reply(true, done);
          finish({ ok: true, ...result });
        } catch (e) {
          reply(false, e.message);
          finish({ error: e.message });
        }
      };

      for (const h of hosts) {
        const server = http.createServer(handler);
        server.on("error", (e) => {
          if (++failed < hosts.length) return;
          finish({ error: e.code === "EADDRINUSE" ? `本機的 ${port} 埠被別的程式占用了` : "沒辦法在本機開啟登入用的連線" });
        });
        server.listen(port, h, () => {
          if (redirect || finished) return;
          redirect = `http://${host}:${server.address().port}${path}`;
          shell.openExternal(authUrl(redirect, state));
        });
        servers.push(server);
      }
    });
  }
  return { start, cancel: (why) => pending?.(why) };
}

function resultPage(ok, text, background = "#1b2a6b,#5b2a86 45%,#c2477a 80%,#f39a5c") {
  const esc = String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<!doctype html><meta charset="utf-8"><title>Glass Widgets</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;font-family:'Segoe UI','Microsoft JhengHei',sans-serif;
background:linear-gradient(160deg,${background});color:#fff">
<div style="padding:36px 44px;border-radius:28px;text-align:center;background:rgba(0,0,0,.22);
box-shadow:inset 0 1px 1px rgba(255,255,255,.5),0 20px 50px rgba(0,0,0,.25)">
<div style="font-size:44px">${ok ? "✓" : "!"}</div><p style="font-size:18px;margin:12px 0 0">${esc}</p></div></body>`;
}

// 下載的圖 → data: 網址；不是圖片就不要（內容類型會寫進網頁裡，不能照單全收）
async function imageData(res) {
  if (!res.ok) return null;
  const type = String(res.headers.get("content-type") || "image/jpeg").split(";")[0].trim().toLowerCase();
  if (!/^image\/(jpeg|png|webp|gif)$/.test(type)) return null;
  return `data:${type};base64,${Buffer.from(await res.arrayBuffer()).toString("base64")}`;
}

module.exports = { seal, unseal, LoginExpired, pkce, createLogin, imageData };
