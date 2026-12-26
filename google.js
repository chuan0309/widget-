// 「使用 Google 帳號登入」→ 讀 Google 日曆、從小組件新增行程（官方 Calendar API）。
//
// 流程跟一般桌面程式一樣：
//   1. 打開瀏覽器到 Google 登入頁，使用者選帳號、按「允許」
//   2. Google 把瀏覽器導回 http://127.0.0.1:<隨機埠>/，這裡開一個只聽本機的小伺服器接住
//   3. 用拿到的 code 換 token（有 PKCE 保護，別人攔到 code 也沒用）
// 程式的 Google 用戶端 ID 是打包時放進去的（oauth.json），使用者不用填任何東西。
// refresh token 用 Windows 加密（safeStorage）存起來。

const { net } = require("electron");
const { seal, unseal, LoginExpired, pkce, createLogin } = require("./login");

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const API = "https://www.googleapis.com/calendar/v3";
// calendar.readonly：讀行事曆清單和行程；calendar.events：新增行程（舊的登入沒有這個，要重新登入一次）
const SCOPES = "openid email https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events";
const WRITE_SCOPE = "https://www.googleapis.com/auth/calendar.events";

function createGoogle({ settings, save, config }) {
  const G = () => settings.calendar.google || (settings.calendar.google = {});
  const configured = () => !!(config.clientId && config.clientSecret);

  async function tokenRequest(form) {
    const res = await net.fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, ...form }).toString(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      if (data.error === "invalid_grant") throw new LoginExpired("Google");
      throw new Error(data.error_description || data.error || `Google 拒絕了登入（${res.status}）`);
    }
    const g = G();
    g.accessToken = seal(data.access_token);
    g.expiresAt = Date.now() + (data.expires_in || 3600) * 1000;
    if (data.refresh_token) g.refreshToken = seal(data.refresh_token);
    if (data.scope) g.scope = data.scope; // 使用者實際允許了哪些權限
    if (data.id_token) {
      try {
        const payload = JSON.parse(Buffer.from(data.id_token.split(".")[1], "base64").toString("utf8"));
        if (payload.email) g.email = payload.email;
      } catch {}
    }
    save();
  }

  async function accessToken() {
    const g = G();
    if (!unseal(g.refreshToken)) throw new LoginExpired("Google");
    if (!unseal(g.accessToken) || (g.expiresAt || 0) - Date.now() < 60 * 1000) {
      await tokenRequest({ grant_type: "refresh_token", refresh_token: unseal(g.refreshToken) });
    }
    return unseal(G().accessToken);
  }

  async function get(path, retried = false) {
    const res = await net.fetch(API + path, { headers: { Authorization: `Bearer ${await accessToken()}` } });
    if (res.status === 401 && !retried) { G().expiresAt = 0; return get(path, true); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error?.message || `Google 日曆回應錯誤（${res.status}）`);
    return data;
  }

  async function post(path, body, retried = false) {
    const res = await net.fetch(API + path, {
      method: "POST",
      headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.status === 401 && !retried) { G().expiresAt = 0; return post(path, body, true); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error?.message || `Google 日曆回應錯誤（${res.status}）`);
    return data;
  }

  /* ───── 登入 ───── */
  const signIn = createLogin();
  function login() {
    if (!configured()) return Promise.resolve({ error: "這個版本沒有設定 Google 登入" });
    const { verifier, challenge } = pkce();
    // 隨機埠：Google 的桌面程式允許任何本機埠
    return signIn.start({
      done: "登入成功！可以關掉這個分頁，回到 Glass Widgets。",
      authUrl: (redirect_uri, state) => `${AUTH_URL}?${new URLSearchParams({
        client_id: config.clientId, redirect_uri, response_type: "code", scope: SCOPES,
        code_challenge: challenge, code_challenge_method: "S256", state,
        access_type: "offline", prompt: "consent select_account",
      })}`,
      async exchange(code, redirect_uri) {
        await tokenRequest({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri });
        return { email: G().email || "" };
      },
    });
  }

  async function logout() {
    signIn.cancel("已登出");
    const rt = unseal(G().refreshToken);
    settings.calendar.google = {};
    save();
    if (rt) {
      try {
        await net.fetch(REVOKE_URL, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token: rt }).toString(),
        });
      } catch {}
    }
  }

  const isLoggedIn = () => !!unseal(G().refreshToken);

  /* ───── 日曆 ───── */
  async function listCalendars() {
    const data = await get("/users/me/calendarList?minAccessRole=reader&maxResults=250");
    const chosen = G().chosen || {};
    return (data.items || [])
      .filter((c) => !c.deleted)
      .map((c) => ({
        id: c.id,
        name: c.summaryOverride || c.summary || c.id,
        color: c.backgroundColor || "#0a84ff",
        primary: !!c.primary,
        canWrite: c.accessRole === "owner" || c.accessRole === "writer",
        // 沒選過的話，跟 Google 日曆網頁上有勾的一樣
        on: c.id in chosen ? !!chosen[c.id] : c.selected !== false,
      }))
      .sort((a, b) => Number(b.primary) - Number(a.primary));
  }

  function chooseCalendar(id, on) {
    const g = G();
    g.chosen = { ...(g.chosen || {}), [id]: !!on };
    save();
  }

  const toMs = (t) => {
    if (t?.dateTime) return new Date(t.dateTime).getTime();
    if (t?.date) { const [y, m, d] = t.date.split("-").map(Number); return new Date(y, m - 1, d).getTime(); }
    return NaN;
  };

  // Google 行程說明可能是 HTML（<a>、<br>…），轉成純文字；連結留網址
  function plainText(html) {
    if (!html) return "";
    const dec = (t) => t.replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
    return dec(String(html).slice(0, 8000) // 只留 4000 字，先切短再轉，不用整篇跑一遍
      .replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href, text) => {
        const t = text.replace(/<\/?[a-z][a-z0-9]*\b[^<>]*>/gi, "").trim(), h = dec(href).replace(/^https:\/\/www\.google\.com\/url\?q=([^&]+).*$/, (_x, q) => { try { return decodeURIComponent(q); } catch { return q; } });
        return !t || dec(t) === h ? h : `${t} ${h}`;
      })
      // 只拿掉真的 HTML 標籤（<b>、</p>…），「預算 <5000」這種文字裡的 < 不會被吃掉
      .replace(/<br\s*\/?>|<\/(p|div|li|h\d)>/gi, "\n").replace(/<li\b[^>]*>/gi, "・").replace(/<\/?[a-z][a-z0-9]*\b[^<>]*>/gi, ""))
      .replace(/\n{3,}/g, "\n\n").trim();
  }

  async function fetchEvents(from, to) {
    if (!isLoggedIn()) return { events: [], sources: [] };
    const cals = (await listCalendars()).filter((c) => c.on);
    const q = new URLSearchParams({
      timeMin: from.toISOString(), timeMax: to.toISOString(),
      singleEvents: "true", orderBy: "startTime", maxResults: "250",
    });
    const results = await Promise.all(cals.map(async (c) => {
      try {
        const data = await get(`/calendars/${encodeURIComponent(c.id)}/events?${q}`);
        return {
          info: { name: c.name, color: c.color },
          events: (data.items || []).filter((e) => e.status !== "cancelled").map((e) => ({
            title: e.summary || "（沒有標題）",
            start: toMs(e.start),
            end: toMs(e.end),
            allDay: !!e.start?.date,
            location: e.location || "",
            color: c.color,
            // 點開行程看細節用：說明（可能有連結）、視訊會議、在 Google 日曆打開
            id: `${c.id}|${e.id}|${e.start?.dateTime || e.start?.date || ""}`,
            notes: plainText(e.description).slice(0, 4000),
            meet: e.hangoutLink || e.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri || "",
            link: e.htmlLink || "",
            calName: c.name,
          })).filter((e) => !Number.isNaN(e.start)),
        };
      } catch (err) {
        return { info: { name: c.name, color: c.color, error: err.message }, events: [] };
      }
    }));
    return { events: results.flatMap((r) => r.events), sources: results.map((r) => r.info) };
  }

  // 有沒有「新增行程」的權限（之前只允許讀取的話要重新登入一次）
  const canWrite = () => isLoggedIn() && String(G().scope || "").split(" ").includes(WRITE_SCOPE);

  // 新增行程：ev = { calendarId, title, allDay, startDate: "2026-11-30", endDate, start: "09:00", end: "10:00",
  //                 location, notes, repeat: "none|daily|weekly|monthly|yearly", remind: 分鐘數（-1＝不提醒、null＝行事曆預設） }
  async function createEvent(ev) {
    const title = String(ev.title || "").trim().slice(0, 300);
    if (!title) throw new Error("請輸入標題");
    const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "");
    const isTime = (v) => /^\d{2}:\d{2}$/.test(v || "");
    const sd = ev.startDate || ev.date, ed = ev.endDate || sd;
    if (!isDate(sd) || !isDate(ed)) throw new Error("日期不對");
    const iso = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
    const plusDay = (v) => { const [y, m, d] = v.split("-").map(Number); return iso(new Date(y, m - 1, d + 1)); };
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    let start, end;
    if (ev.allDay) {
      if (ed < sd) throw new Error("結束日期比開始早");
      start = { date: sd };
      end = { date: plusDay(ed) }; // Google 的整天行程：結束日是「最後一天的隔天」
    } else {
      if (!isTime(ev.start) || !isTime(ev.end)) throw new Error("時間不對");
      // 同一天、結束時間不比開始晚＝跨到隔天（例如 23:00–00:30）
      const endDate = ed === sd && ev.end <= ev.start ? plusDay(sd) : ed;
      if (`${endDate}T${ev.end}` <= `${sd}T${ev.start}`) throw new Error("結束時間比開始早");
      start = { dateTime: `${sd}T${ev.start}:00`, timeZone: tz };
      end = { dateTime: `${endDate}T${ev.end}:00`, timeZone: tz };
    }
    const body = { summary: title, start, end };
    const loc = String(ev.location || "").trim().slice(0, 300);
    if (loc) body.location = loc;
    const notes = String(ev.notes || "").trim().slice(0, 4000);
    if (notes) body.description = notes;
    const FREQ = { daily: "DAILY", weekly: "WEEKLY", monthly: "MONTHLY", yearly: "YEARLY" };
    if (FREQ[ev.repeat]) body.recurrence = [`RRULE:FREQ=${FREQ[ev.repeat]}`];
    if (ev.remind != null) {
      const m = Number(ev.remind);
      body.reminders = m < 0 ? { useDefault: false, overrides: [] } : { useDefault: false, overrides: [{ method: "popup", minutes: Math.min(40320, Math.max(0, Math.round(m))) }] };
    }
    const cal = String(ev.calendarId || "primary");
    const data = await post(`/calendars/${encodeURIComponent(cal)}/events`, body);
    return { id: data.id, link: data.htmlLink };
  }

  return { configured, login, logout, isLoggedIn, listCalendars, chooseCalendar, fetchEvents, canWrite, createEvent, email: () => G().email || "" };
}

module.exports = { createGoogle };
