// 「登入 Spotify」→ 音樂小組件沒在播放時，顯示最近一個月常聽的歌、歌手、播放清單（官方 Web API）。
//
// 流程跟 Google 登入一樣（PKCE，不需要 client secret）：
//   1. 打開瀏覽器到 Spotify 登入頁，使用者按「同意」
//   2. Spotify 把瀏覽器導回 http://127.0.0.1:47834/callback，這裡開一個只聽本機的小伺服器接住
//   3. 用拿到的 code 換 token
// Client ID 來自使用者自己在 developer.spotify.com 建的 App（設定頁裡貼上），或打包時的 oauth.json。
// refresh token 用 Windows 加密（safeStorage）存起來。

const { net } = require("electron");
const { seal, unseal, LoginExpired, pkce, createLogin, imageData } = require("./login");
const ArtCache = require("./art-cache");

const AUTH_URL = "https://accounts.spotify.com/authorize";
const TOKEN_URL = "https://accounts.spotify.com/api/token";
const API = "https://api.spotify.com/v1";
const PORT = 47834;
const REDIRECT = `http://127.0.0.1:${PORT}/callback`; // 給使用者貼到 Spotify App 設定的
// 讀：最常聽的歌和歌手、最近播放紀錄、自己的播放清單、現在正在播什麼（手機、喇叭上播的也算）
// 改：只有「播放／暫停／上一首／下一首」（在手機上播時，小組件的按鈕才按得動；這個 Spotify 要 Premium）
const NOW_SCOPE = "user-read-playback-state";
const SCOPES = `user-top-read user-read-recently-played playlist-read-private ${NOW_SCOPE} user-modify-playback-state`;
const FAV_TTL = 30 * 60 * 1000; // 常聽清單 30 分鐘更新一次就夠了

function createSpotify({ settings, save, builtInClientId, log = () => {} }) {
  const S = () => settings.spotify || (settings.spotify = {});
  const clientId = () => String(S().clientId || builtInClientId || "").trim();

  async function tokenRequest(form) {
    const res = await net.fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId(), ...form }).toString(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      if (data.error === "invalid_grant") throw new LoginExpired("Spotify");
      throw new Error(data.error_description || data.error || `Spotify 拒絕了登入（${res.status}）`);
    }
    const s = S();
    s.accessToken = seal(data.access_token);
    s.expiresAt = Date.now() + (data.expires_in || 3600) * 1000;
    if (data.refresh_token) s.refreshToken = seal(data.refresh_token); // Spotify 有時會換一組新的
    if (typeof data.scope === "string") s.scope = data.scope; // 記下拿到哪些權限（舊的登入沒有「正在播放」）
    save();
  }

  async function accessToken() {
    const s = S();
    if (!unseal(s.refreshToken)) throw new LoginExpired("Spotify");
    if (!unseal(s.accessToken) || (s.expiresAt || 0) - Date.now() < 60 * 1000) {
      await tokenRequest({ grant_type: "refresh_token", refresh_token: unseal(s.refreshToken) });
    }
    return unseal(S().accessToken);
  }

  async function get(path, retried = false, method = "GET") {
    const res = await net.fetch(API + path, { method, headers: { Authorization: `Bearer ${await accessToken()}` } });
    if (res.status === 401 && !retried) { S().expiresAt = 0; return get(path, true, method); }
    const data = await res.json().catch(() => ({})); // 204（沒在播放、按鈕成功）沒有內容
    if (!res.ok) {
      const err = new Error(data.error?.message || `Spotify 回應錯誤（${res.status}）`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  /* ───── 登入 ───── */
  const signIn = createLogin();
  function login() {
    if (!clientId()) return Promise.resolve({ error: "請先貼上 Spotify App 的 Client ID" });
    const { verifier, challenge } = pkce();
    return signIn.start({
      port: PORT, path: "/callback", background: "#0f3d24,#1db954 55%,#1ed760",
      done: "登入成功！可以關掉這個分頁，回到 Glass Widgets。",
      denied: (q) => (q.get("error") === "access_denied" ? "你沒有按同意。" : `Spotify 回傳：${q.get("error") || "沒有授權碼"}`),
      authUrl: (redirect_uri, state) => `${AUTH_URL}?${new URLSearchParams({
        client_id: clientId(), response_type: "code", redirect_uri, scope: SCOPES,
        code_challenge_method: "S256", code_challenge: challenge, state,
      })}`,
      async exchange(code, redirect_uri) {
        await tokenRequest({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri });
        try { const me = await get("/me"); S().name = me.display_name || me.id || ""; save(); } catch {}
        fav = null;
        return { name: S().name || "" };
      },
    });
  }

  function logout() {
    signIn.cancel("已登出");
    const keep = S().clientId;
    settings.spotify = keep ? { clientId: keep } : {};
    fav = null;
    imgCache.clear();
    save();
  }

  const isLoggedIn = () => !!unseal(S().refreshToken);
  // 舊的登入沒有讀「正在播放」的權限 → 要重新登入一次（還不知道的話先當作有，試了被拒絕再說）
  const needsRelogin = () => isLoggedIn() && typeof S().scope === "string" && !S().scope.split(" ").includes(NOW_SCOPE);

  /* ───── 最近常聽 ───── */
  // 封面挑 300px 左右那張（Spotify 通常給 640、300、64 三種）
  const pickImage = (images) => {
    const list = (images || []).filter((i) => i?.url);
    if (!list.length) return null;
    return (list.find((i) => (i.width || 0) >= 160 && (i.width || 0) <= 320) || list[0]).url;
  };
  // 圖先在這裡下載成 data: 網址：小組件不用連外網，也能取顏色當背景
  const imgCache = new ArtCache(40, 4 * 1024 * 1024);
  async function toData(url) {
    if (!url) return null;
    if (imgCache.has(url)) return imgCache.get(url);
    try {
      const data = await imageData(await net.fetch(url));
      if (!data) return null;
      imgCache.set(url, data);
      return data;
    } catch { return null; }
  }

  let fav = null; // { at, items: [{ type, name, sub, uri, img }] }
  let loading = null;
  async function favorites(force = false) {
    if (!isLoggedIn()) return { loggedIn: false, items: [] };
    if (!force && fav && Date.now() - fav.at < FAV_TTL) return { loggedIn: true, items: fav.items, last: fav.last };
    if (loading) return loading;
    loading = (async () => {
      try {
        const safe = (p) => p.catch((e) => { log("spotify", e.status || "", e.message); if (e.loginExpired) throw e; return null; });
        const [tracks, artists, recent] = await Promise.all([
          safe(get("/me/top/tracks?time_range=short_term&limit=12")),
          safe(get("/me/top/artists?time_range=short_term&limit=12")),
          safe(get("/me/player/recently-played?limit=50")),
        ]);
        // 歌：同一張專輯只放一次（封面一樣看起來會重複）
        const seenAlbum = new Set();
        const T = (tracks?.items || []).filter((t) => !seenAlbum.has(t.album?.id) && seenAlbum.add(t.album?.id)).map((t) => ({
          type: "track", name: t.name, sub: (t.artists || []).map((a) => a.name).join("、"), uri: t.uri, img: pickImage(t.album?.images),
        }));
        const A = (artists?.items || []).map((a) => ({ type: "artist", name: a.name, sub: "歌手", uri: a.uri, img: pickImage(a.images) }));
        // 播放清單：最近播放紀錄裡，從哪個清單播最多次
        const count = new Map();
        for (const it of recent?.items || []) {
          const c = it.context;
          if (c?.type === "playlist" && c.uri) count.set(c.uri, (count.get(c.uri) || 0) + 1);
        }
        const P = [];
        for (const uri of [...count.keys()].sort((a, b) => count.get(b) - count.get(a)).slice(0, 6)) {
          try {
            const p = await get(`/playlists/${uri.split(":").pop()}?fields=name,uri,images,owner(display_name)`);
            P.push({ type: "playlist", name: p.name, sub: "播放清單", uri: p.uri, img: pickImage(p.images) });
          } catch {} // Spotify 自己做的清單（每日精選之類）新 App 可能讀不到，跳過
        }
        if (P.length < 2) {
          const mine = await safe(get("/me/playlists?limit=10"));
          for (const p of mine?.items || []) if (!P.some((x) => x.uri === p.uri)) P.push({ type: "playlist", name: p.name, sub: "播放清單", uri: p.uri, img: pickImage(p.images) });
        }
        // 像 iPhone 的 Spotify 小工具那樣混著排：歌、清單、歌、歌手、歌手、清單、歌、歌手…
        const pattern = ["track", "playlist", "track", "artist", "artist", "playlist", "track", "artist", "track", "playlist", "artist", "track"];
        const pools = { track: T, artist: A, playlist: P };
        const items = [];
        const seen = new Set();
        for (let round = 0; items.length < 12 && round < 4; round++) {
          let added = false;
          for (const kind of pattern) {
            const next = pools[kind].find((x) => !seen.has(x.uri) && x.img);
            if (!next) continue;
            seen.add(next.uri);
            items.push(next);
            added = true;
            if (items.length >= 12) break;
          }
          if (!added) break;
        }
        // 上一首聽的歌：沒在播放時，小組件上面那塊顯示它（跟 iPhone 一樣）
        const lt = recent?.items?.[0]?.track;
        const last = lt ? { title: lt.name, artist: (lt.artists || []).map((a) => a.name).join("、"), uri: lt.uri, art: pickImage(lt.album?.images) } : null;
        await Promise.all([
          ...items.map(async (x) => { x.img = await toData(x.img); }),
          last && (async () => { last.art = await toData(last.art); })(),
        ]);
        fav = { at: Date.now(), items: items.filter((x) => x.img), last };
        log("spotify favorites", { tracks: T.length, artists: A.length, playlists: P.length, shown: fav.items.length });
        return { loggedIn: true, items: fav.items, last };
      } catch (e) {
        return { loggedIn: isLoggedIn(), items: fav?.items || [], last: fav?.last || null, error: e.message };
      } finally { loading = null; }
    })();
    return loading;
  }

  /* ───── 正在播放：用帳號問 Spotify，不管在電腦、手機還是喇叭上播都知道 ───── */
  // 回傳 null = 沒在播／讀不到；封面、歌名都是 Spotify 自己的，不用猜
  let nowWait = 0;
  async function nowPlaying() {
    if (!isLoggedIn() || needsRelogin() || Date.now() < nowWait) return null;
    try {
      const d = await get("/me/player?additional_types=episode");
      const it = d?.item;
      if (!it) return null;
      const ep = it.type === "episode";
      return {
        id: it.id || it.uri, uri: it.uri, title: it.name,
        artist: ep ? it.show?.name || "" : (it.artists || []).map((a) => a.name).join("、"),
        album: ep ? "" : it.album?.name || "",
        art: await toData(pickImage(ep ? it.images || it.show?.images : it.album?.images)),
        playing: !!d.is_playing, pos: (d.progress_ms || 0) / 1000, dur: (it.duration_ms || 0) / 1000, upd: Date.now(),
        device: d.device?.name || "",
      };
    } catch (e) {
      if (e.loginExpired) return null;
      log("spotify now", e.status || "", e.message);
      // 權限不夠（舊的登入）→ 記下來，設定頁會請你重新登入；問太快（429）→ 休息一分鐘
      if ((e.status === 401 || e.status === 403) && typeof S().scope !== "string") { S().scope = ""; save(); }
      nowWait = Date.now() + (e.status === 429 ? 60000 : 15000);
      return null;
    }
  }
  // 小組件上的按鈕（只在「別的裝置在播」時用；電腦上播的走 Windows）
  async function control(cmd) {
    const path = { play: ["/me/player/play", "PUT"], pause: ["/me/player/pause", "PUT"], next: ["/me/player/next", "POST"], prev: ["/me/player/previous", "POST"] }[cmd];
    if (!path) return { error: "不支援" };
    try { await get(path[0], false, path[1]); return { ok: true }; }
    catch (e) {
      log("spotify control", cmd, e.status || "", e.message);
      return { error: e.status === 403 ? "用 Spotify 帳號控制播放需要 Premium" : e.message };
    }
  }

  return {
    login, logout, isLoggedIn, favorites, nowPlaying, control,
    status: () => ({ loggedIn: isLoggedIn(), needsRelogin: needsRelogin(), name: S().name || "", clientId: S().clientId || "", builtIn: !!builtInClientId, redirect: REDIRECT }),
    setClientId: (id) => { S().clientId = String(id || "").trim(); save(); },
  };
}

module.exports = { createSpotify };
