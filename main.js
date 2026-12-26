const { app, BrowserWindow, Tray, Menu, ipcMain, screen, nativeTheme, nativeImage, shell, net, powerMonitor, session, desktopCapturer, dialog } = require("electron");
const { spawn } = require("child_process");
const path = require("path");
const os = require("os");
const fs = require("fs");
const net4 = require("net"); // Electron 也有一個 net，這個是 Node 的
const { createPinterestApi } = require("./pinterest-api");
const { autoUpdater } = require("electron-updater");
const wallpaper = require("./wallpaper");
const { createCalendar } = require("./calendar");
const { createGoogle } = require("./google");
const ArtCache = require("./art-cache");
const { createSpotify } = require("./spotify");
const { createCwa } = require("./cwa");
const { createBus } = require("./bus");
const { createPhonePush, KINDS: PHONE_KINDS } = require("./phone-push");
const { notificationKind, notificationName, NOTIFICATION_MODELS } = require("./renderer/devices");
const { createDevicePics } = require("./device-pics");
const { createHue } = require("./hue");
const { createMatterHome } = require("./matter-home");
const { imageData } = require("./login");

// Chromium 會判斷視窗「有沒有被擋住」，被擋住就不畫。我們的小組件視窗是放在桌面最底層的
// 全螢幕透明視窗，Windows 上常被誤判成「一直被擋住」，結果整個不畫、小組件全部不見。
// 關掉這個判斷；省電改由我們自己處理（鎖定、睡眠時暫停）。
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
// 省記憶體：網路功能放在主程式裡跑，不要另外開一個程序（少一個常駐程序，大約省 40～70 MB）
app.commandLine.appendSwitch("enable-features", "NetworkServiceInProcess2");

// 「使用 Google／Pinterest 帳號登入」需要的程式 ID，打包時由 GitHub 放進 oauth.json（不在原始碼裡）。
// 自己開發時也可以用環境變數 GW_GOOGLE_CLIENT_ID 等等。
function loadOAuthConfig() {
  let f = {};
  try { f = JSON.parse(fs.readFileSync(path.join(__dirname, "oauth.json"), "utf8")); } catch {}
  const e = process.env;
  // 去掉前後的空白和換行（貼到 GitHub Secrets 時常常多一個換行，Google 會說找不到用戶端）
  const t = (...v) => String(v.find((x) => x) || "").trim();
  return {
    google: {
      clientId: t(f.google?.clientId, e.GW_GOOGLE_CLIENT_ID),
      clientSecret: t(f.google?.clientSecret, e.GW_GOOGLE_CLIENT_SECRET),
    },
    pinterest: {
      appId: t(f.pinterest?.appId, e.GW_PINTEREST_APP_ID),
      appSecret: t(f.pinterest?.appSecret, e.GW_PINTEREST_APP_SECRET),
    },
    spotify: { clientId: t(f.spotify?.clientId, e.GW_SPOTIFY_CLIENT_ID) },
  };
}
const OAUTH = loadOAuthConfig();

/* ───────── 設定檔（存在 %APPDATA%\Glass Widgets\settings.json）───────── */
const SETTINGS_FILE = path.join(app.getPath("userData"), "settings.json");

// 診斷記錄：小組件視窗每一步的狀態寫在設定資料夾的 debug.log（每次啟動重新開始，最多 200 KB）
const DEBUG_LOG = path.join(app.getPath("userData"), "debug.log");
try { fs.mkdirSync(path.dirname(DEBUG_LOG), { recursive: true }); fs.writeFileSync(DEBUG_LOG, ""); } catch {}
function log(...args) {
  try {
    if (fs.statSync(DEBUG_LOG).size > 200 * 1024) return;
    const line = args.map((a) => typeof a === "string" ? a : JSON.stringify(a)).join(" ");
    fs.appendFileSync(DEBUG_LOG, `${new Date().toISOString()} ${line}\n`);
  } catch {}
}
log("start", { version: app.getVersion(), os: os.release(), electron: process.versions.electron });
// 疊放自動輪播可以選的間隔（秒）：1 分鐘～1 小時
const ROTATE_SECS = [60, 120, 300, 600, 900, 1800, 3600];
const DEFAULTS = {
  glass: "ios", // 大圓角＋模糊桌布（像 iPhone）
  tint: 30, // 玻璃的透明程度：0 = 最透明，100 = 顏色最深（像 iOS 的「透明 ↔ 不同色調」）
  widgets: { clock: true, weather: true, battery: true, calendar: true, pinterest: true, aqi: false, home: false, music: false, bus: false },
  sizes: { clock: "s", weather: "s", battery: "m", calendar: "m", pinterest: "l", aqi: "s", home: "m", music: "m", bus: "m" }, // s 小、m 中、l 大
  positions: {},
  city: { name: "台北市", lat: 25.033, lon: 121.565 },
  weatherAuto: true, // 天氣自動定位
  // mode "rss"：讀公開網址；mode "api"：登入帳號（官方 API）
  pinterest: { mode: "rss", feed: "" },
  bluetooth: { notifyConnect: true, notifyLow: true, lowThreshold: 20, muted: {}, artwork: {} },
  calendar: {}, // calendar.google：Google 登入資料（google.js，加密存）
  batteryWidget: { hidden: {}, removed: {}, order: [], nearbyPods: false }, // 電量小組件：哪些裝置不要顯示、從清單移除的裝置（id → 名稱，也不通知）、排列順序、要不要顯示附近的 AirPods（分不出是誰的，預設關）
  weatherSource: "openmeteo", // 天氣資料：openmeteo（免註冊）／cwa（中央氣象署，要授權碼）
  cwa: { key: "" },
  phonePush: { on: false, token: "" }, // 捷徑：iPhone、iPad 直接把電量傳給電腦
  // 大時鐘：世界時鐘的 4 個城市
  worldClocks: [
    { name: "台北", tz: "Asia/Taipei" }, { name: "東京", tz: "Asia/Tokyo" },
    { name: "倫敦", tz: "Europe/London" }, { name: "紐約", tz: "America/New_York" },
  ],
  pinInterval: 30, // Pinterest 小組件換圖間隔（分鐘，10～120）
  fontWeight: 600, // 小組件字體粗細：300（細）～ 800（粗），管理程式用滑桿調
  boldText: false,
  background: "glass", // 小組件背景：auto 全彩跟隨系統／clear 透明／glass 透明玻璃／dark 深色／light 淺色／tinted 不同色調
  clearTone: "auto", // 透明外觀：淺色、深色或跟隨 Windows
  desktopLayer: true, // 小組件固定在桌面那一層（其他視窗永遠蓋在上面）
  stacks: [], // 疊放：[{ id, items: ["clock", "weather"], size: "s", rotate: false, rotateSec: 60 }]
};
const FIRST_RUN = !fs.existsSync(SETTINGS_FILE);
function loadSettings() {
  try {
    const saved = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"));
    if (saved.glass === "transparent") saved.glass = "ios"; // 舊版設定
    return {
      ...DEFAULTS, ...saved,
      widgets: { ...DEFAULTS.widgets, ...saved.widgets, audio: undefined }, // 音訊輸出拿掉了
      sizes: { ...DEFAULTS.sizes, ...saved.sizes },
      calendar: { ...DEFAULTS.calendar, ...saved.calendar, sources: undefined }, // 舊版的 iCal 網址不再使用
      batteryWidget: { ...DEFAULTS.batteryWidget, ...saved.batteryWidget, small: undefined }, // small：以前可以選的樣式，現在固定
      audio: undefined, // 音訊輸出拿掉了
      // 拿掉已經不存在的小組件（例如舊版的手機連結、音訊輸出）
      stacks: (Array.isArray(saved.stacks) ? saved.stacks : [])
        .map((st) => ({ ...st, items: (st.items || []).filter((k) => ["battery", "clock", "weather", "aqi", "calendar", "pinterest", "home", "music", "bus"].includes(k)) }))
        .filter((st) => st.items.length > 0),
      pinterest: { ...DEFAULTS.pinterest, ...saved.pinterest },
      bluetooth: { ...DEFAULTS.bluetooth, ...saved.bluetooth, muted: { ...saved.bluetooth?.muted }, artwork: { ...saved.bluetooth?.artwork }, motion: undefined },
    };
  } catch {
    // 檔案壞了：留一份起來，不然下次存檔就整個蓋掉了
    if (!FIRST_RUN) try { fs.copyFileSync(SETTINGS_FILE, SETTINGS_FILE + ".broken"); } catch {}
    return structuredClone(DEFAULTS);
  }
}
let settings = loadSettings();
// 舊版存的是 "bold"／"light"
function fontWeightOf(v) {
  if (v === "light") return 400;
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(800, Math.max(300, Math.round(n / 50) * 50)) : 600;
}
function widgetFontSettings() {
  return { fontWeight: fontWeightOf(settings.fontWeight), boldText: settings.boldText === true };
}
// 先寫到旁邊的暫存檔再換過去：寫到一半當機、斷電，原本的設定還在
function saveSettings() {
  const text = JSON.stringify(settings, null, 2);
  fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });
  try {
    fs.writeFileSync(SETTINGS_FILE + ".tmp", text);
    fs.renameSync(SETTINGS_FILE + ".tmp", SETTINGS_FILE);
  } catch { fs.writeFileSync(SETTINGS_FILE, text); } // 檔案剛好被防毒軟體之類的占住，換不過去
}

/* ───────── 鎖住視窗 ───────── */
// 我們的視窗只顯示程式自己的頁面：不准跳到別的網頁、開新視窗、嵌入網頁。
// 萬一哪天有外面的內容混進來，也拿不到小組件能用的功能
app.on("web-contents-created", (_e, wc) => {
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  for (const ev of ["will-navigate", "will-frame-navigate", "will-redirect", "will-attach-webview"]) wc.on(ev, (e) => e.preventDefault());
});
// 相機、麥克風、定位…都不給，只留「複製文字」
function lockPermissions() {
  const ok = (permission) => permission === "clipboard-sanitized-write";
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => done(ok(permission)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => ok(permission));
}

/* ───────── 小組件：全部放在「一個」透明視窗裡 ───────── */
// 以前一個小組件一個視窗（每個都是一份瀏覽器，很吃記憶體）。現在整個主螢幕只有一個
// 透明、點得穿的視窗，所有小組件都畫在裡面：記憶體少很多，拖動也只是畫面裡的移動，很順。
const KINDS = ["battery", "clock", "weather", "aqi", "calendar", "pinterest", "home", "music", "bus"]; // 也是預設排列的順序
const SIZES = {
  s: { width: 170, height: 170, cols: 1, rows: 1 },
  m: { width: 356, height: 170, cols: 2, rows: 1 },
  l: { width: 356, height: 356, cols: 2, rows: 2 },
};
const CELL = 186; // 170 + 16 間距
const WIDGET_NAMES = { clock: "時鐘", weather: "天氣", battery: "電量", calendar: "Google 日曆", pinterest: "Pinterest", aqi: "空氣品質", home: "家庭", music: "音樂", bus: "公車" };

// 小組件的 key：一般小組件就是種類名稱（"clock"），疊放是 "stack:<id>"
const stackOf = (key) => String(key).startsWith("stack:") ? (settings.stacks || []).find((st) => `stack:${st.id}` === key) : null;
const sizeOf = (key) => {
  const v = stackOf(key)?.size ?? settings.sizes[key];
  return SIZES[v] ? v : "s";
};
const widgetName = (key) => {
  const st = stackOf(key);
  return st ? `疊放：${st.items.map((k) => WIDGET_NAMES[k]).join("、")}` : WIDGET_NAMES[key];
};
const widgetKeys = () => [
  ...KINDS.filter((k) => settings.widgets[k]),
  ...(settings.stacks || []).map((st) => `stack:${st.id}`),
];

// 沒存過位置的小組件：從螢幕右上角開始，像 iPhone 主畫面一樣兩欄往下排
function defaultPosition(kind) {
  const wa = screen.getPrimaryDisplay().workArea;
  const left = wa.x + wa.width - 24 - (CELL * 2 - 16);
  const top = wa.y + 24;
  const st = stackOf(kind);
  if (st) {
    const i = settings.stacks.indexOf(st);
    return { x: left - 16 - SIZES[sizeOf(kind)].width, y: top + i * (SIZES[sizeOf(kind)].height + 16) };
  }
  const used = new Set();
  for (const k of KINDS) {
    if (!settings.widgets[k] && k !== kind) continue;
    const { cols, rows } = SIZES[sizeOf(k)];
    for (let r = 0; ; r++) {
      for (let c = 0; c + cols <= 2; c++) {
        const cells = [];
        for (let dr = 0; dr < rows; dr++) for (let dc = 0; dc < cols; dc++) cells.push(`${r + dr},${c + dc}`);
        if (cells.some((x) => used.has(x))) continue;
        cells.forEach((x) => used.add(x));
        if (k === kind) return { x: left + c * CELL, y: top + r * CELL };
        r = Infinity; break;
      }
      if (r === Infinity) break;
    }
  }
  return { x: left, y: top };
}

let hostWin = null;
let hostArea = null; // 小組件可以擺的範圍＝主螢幕扣掉工作列
// 視窗實際蓋住的那一段（相對 hostArea 的 x 和寬）。4K 螢幕上整片透明視窗光畫面快取就要大約 100 MB，
// 所以平常只留小組件那幾排，拖曳時才放大到整個螢幕（由畫面那邊決定）
let hostView = null;

// 給畫面的排版：每個小組件在視窗裡的位置（相對座標），超出螢幕的拉回來
function layoutItems() {
  const a = hostArea;
  return widgetKeys().map((key) => {
    const size = sizeOf(key);
    const { width, height } = SIZES[size];
    // 格子（間距、中大尺寸的寬高）以畫面那邊為準：畫面依螢幕大小把間距撐開，載入時對齊格子再存回來。
    // 這裡的 SIZES 是最小尺寸，只用來「不要跑出螢幕」；畫面的尺寸只會比它大，所以對齊好的位置不會被這裡夾到
    const p = settings.positions[key] || defaultPosition(key);
    const x = Math.min(Math.max(p.x - a.x, 0), a.width - width);
    const y = Math.min(Math.max(p.y - a.y, 0), a.height - height);
    const st = stackOf(key);
    // 舊版設定可能還留著已經拿掉的小組件（例如手機連結），只留現在有的
    const kinds = (st ? st.items : [key]).filter((k) => KINDS.includes(k));
    return { key, kinds, size, x, y, rotate: st?.rotate ? st.rotateSec || 60 : 0 }; // 自動輪播：幾秒換一個（0＝不輪播）
  }).filter((it) => it.kinds.length > 0);
}
function sendLayout() {
  if (hostWin && !hostWin.isDestroyed()) hostWin.webContents.send("host:layout", layoutItems());
}

// 桌布在螢幕上的範圍（「跨螢幕延伸」的桌布以全部螢幕合起來算）
function wallpaperArea() {
  const display = screen.getPrimaryDisplay();
  if (wallInfo?.mode !== "span") return { area: display.bounds, scale: display.scaleFactor };
  const all = screen.getAllDisplays().map((d) => d.bounds);
  const x = Math.min(...all.map((r) => r.x)), y = Math.min(...all.map((r) => r.y));
  return {
    area: { x, y, width: Math.max(...all.map((r) => r.x + r.width)) - x, height: Math.max(...all.map((r) => r.y + r.height)) - y },
    scale: display.scaleFactor,
  };
}
function sendHostInit() {
  if (!hostWin || hostWin.isDestroyed()) return;
  hostWin.webContents.send("host:init", { host: hostArea, view: hostView, wall: wallInfo, ...wallpaperArea(), tint: settings.tint, background: bgPayload(), ...widgetFontSettings(), pinInterval: settings.pinInterval, worldClocks: settings.worldClocks });
  sendLayout();
}

function createHost() {
  hostArea = screen.getPrimaryDisplay().workArea;
  hostView = { x: 0, width: hostArea.width };
  hostWin = new BrowserWindow({
    ...hostArea,
    transparent: true, frame: false, backgroundColor: "#00000000", hasShadow: false,
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, show: false,
    webPreferences: { preload: path.join(__dirname, "preload.js"), sandbox: true, backgroundThrottling: true, spellcheck: false },
  });
  // 平常整個視窗點得穿；滑鼠移到小組件上時，畫面會請主程式暫時接收滑鼠
  hostWin.setIgnoreMouseEvents(true, { forward: true });
  log("host created", { area: hostArea, scale: screen.getPrimaryDisplay().scaleFactor, displays: screen.getAllDisplays().length });
  hostWin.loadFile(path.join(__dirname, "renderer", "host.html"));
  hostWin.webContents.on("did-finish-load", () => { log("host loaded"); sendHostInit(); });
  hostWin.webContents.on("did-fail-load", (_e, code, desc) => log("host load failed", code, desc));
  hostWin.webContents.on("console-message", (_e, level, message, line, source) => {
    if (level >= 1) log("host console", level, message, `${path.basename(String(source))}:${line}`);
  });
  // 先用「完全透明」的方式秀出視窗，等小組件真的畫好（畫面回報 host:painted）才變不透明。
  // 以前一秀出來畫面還沒畫好，Windows 會先塗一整片灰色蓋住桌面，要等很久才消失
  const hw = hostWin;
  hw.setOpacity(0);
  const reveal = (why) => {
    if (hw.isDestroyed() || hw.revealed) return;
    log("host reveal", why);
    hw.revealed = true;
    hw.setOpacity(1);
  };
  const show = (why) => {
    if (hw.isDestroyed() || hw.isVisible()) return;
    log("host show", why);
    hw.showInactive();
    pinToDesktop(hw);
    setTimeout(() => reveal("fallback after 6 s"), 6000); // 萬一畫面沒回報
  };
  hw.webContents.ipc.once("host:painted", () => setTimeout(() => reveal("painted"), 50));
  hostWin.once("ready-to-show", () => show("ready-to-show"));
  setTimeout(() => show("fallback after 4 s"), 4000); // 萬一 ready-to-show 沒來
  setTimeout(() => {
    if (!hostWin || hostWin.isDestroyed()) return log("host gone after 8 s");
    log("host state after 8 s", { visible: hostWin.isVisible(), bounds: hostWin.getBounds(), minimized: hostWin.isMinimized(), widgets: layoutItems().length });
    hostWin.webContents.executeJavaScript("({ cards: document.querySelectorAll('.card').length, api: typeof window.api, size: [innerWidth, innerHeight], visibility: document.visibilityState })")
      .then((r) => log("host page", r)).catch((err) => log("host page check failed", String(err)));
  }, 8000);
  // 點過小組件之後視窗會跑到最上面，點別的地方時就放回桌面那一層
  hostWin.on("blur", () => { hostWin.setIgnoreMouseEvents(true, { forward: true }); pinToDesktop(hostWin); });
  const win = hostWin;
  win.on("closed", () => { if (hostWin === win) hostWin = null; });
  // 畫面程式萬一當掉，自動重開，不會讓小組件整個消失
  hostWin.webContents.on("render-process-gone", (_e, d) => {
    log("host renderer gone", d);
    if (app.isQuitting) return;
    hostWin?.destroy();
    setTimeout(() => createHost(), 1000);
  });
}

function fitHostToScreen() {
  if (!hostWin || hostWin.isDestroyed()) return;
  hostArea = screen.getPrimaryDisplay().workArea;
  hostView = { x: 0, width: hostArea.width };
  hostWin.setBounds(hostArea);
  sendHostInit();
}

ipcMain.on("host:interactive", (_e, on) => hostWin?.setIgnoreMouseEvents(!on, { forward: true }));
// 換視窗範圍：視窗先動、裡面的小組件晚一兩格才跟上，會閃到旁邊去，所以中間先變透明，畫好再出來
let hostViewTimer = null;
const showHostView = () => { clearTimeout(hostViewTimer); if (hostWin && !hostWin.isDestroyed() && hostWin.revealed) hostWin.setOpacity(1); };
ipcMain.handle("host:view", (_e, x, width) => {
  if (!hostArea || !hostWin || hostWin.isDestroyed()) return hostView;
  const w = Math.min(Math.max(Math.round(Number(width)) || hostArea.width, 100), hostArea.width);
  const left = Math.min(Math.max(Math.round(Number(x)) || 0, 0), hostArea.width - w);
  if (hostView.x === left && hostView.width === w) return hostView;
  if (hostWin.revealed) hostWin.setOpacity(0);
  hostView = { x: left, width: w };
  hostWin.setBounds({ x: hostArea.x + left, y: hostArea.y, width: w, height: hostArea.height });
  log("host view", hostView);
  clearTimeout(hostViewTimer);
  hostViewTimer = setTimeout(showHostView, 500); // 萬一畫面沒回報
  return hostView;
});
ipcMain.on("host:view-done", showHostView);
ipcMain.on("host:move", (_e, key, x, y) => {
  if (!hostArea || !widgetKeys().includes(key)) return;
  settings.positions[key] = { x: Math.round(hostArea.x + Number(x)), y: Math.round(hostArea.y + Number(y)) };
  // 換螢幕、更新後重新對齊時會一次搬好幾個小組件：合併成一次存檔
  clearTimeout(moveSaveTimer);
  moveSaveTimer = setTimeout(saveSettings, 300);
});
let moveSaveTimer = null;

// 傳資料給小組件（全部都在同一個視窗）
function sendToKind(_kind, channel, data) {
  if (hostWin && !hostWin.isDestroyed()) hostWin.webContents.send(channel, data);
}
function reloadKind(kind) {
  if (kind === "weather") sendToKind("weather", "weather:refresh");
}

// 拖動透明度滑桿時，桌面上的小組件即時跟著變
function setTint(value, save) {
  settings.tint = Math.min(100, Math.max(0, Math.round(Number(value) || 0)));
  sendToKind(null, "glass:tint", settings.tint);
  if (save) saveSettings();
}
ipcMain.on("glass:tint-preview", (_e, v) => setTint(v, false));

function setWidgetSize(kind, size) {
  if (!SIZES[size]) return;
  const st = stackOf(kind);
  if (st) st.size = size; else settings.sizes[kind] = size;
  saveSettings();
  managerWin?.webContents.send("mgr:refresh");
  sendLayout();
}

// 在小組件上按右鍵
ipcMain.on("widget:menu", (e, key) => {
  key = String(key);
  if (!widgetKeys().includes(key)) return;
  const cur = sizeOf(key);
  Menu.buildFromTemplate([
    { label: widgetName(key), enabled: false },
    { type: "separator" },
    { label: "小", type: "radio", checked: cur === "s", click: () => setWidgetSize(key, "s") },
    { label: "中", type: "radio", checked: cur === "m", click: () => setWidgetSize(key, "m") },
    { label: "大", type: "radio", checked: cur === "l", click: () => setWidgetSize(key, "l") },
    { type: "separator" },
    // 家庭：進入排列模式，直接拖方塊換位置
    ...((stackOf(key)?.items || [key]).includes("home")
      ? [{ label: "排列家庭方塊…", click: () => hostWin?.webContents.send("home:arrange", key) }, { type: "separator" }]
      : []),
    ...(stackOf(key)
      ? [
          { label: "編輯這個疊放…", click: () => openManager("widgets") },
          { label: "移除這個疊放", click: () => { removeStack(key); managerWin?.webContents.send("mgr:refresh"); } },
        ]
      : [{ label: "移除這個小組件", click: () => { setWidgetEnabled(key, false); saveSettings(); managerWin?.webContents.send("mgr:refresh"); } }]),
    { label: "開啟 Glass Widgets", click: () => openManager("widgets") },
  ]).popup({ window: hostWin });
});

/* ───────── 小組件固定在「桌面那一層」───────── */
// Chrome 之類的視窗永遠蓋在小組件上面；按 Win+D 也不會把小組件藏起來
function pinToDesktop(win) {
  if (process.platform !== "win32" || !win || win.isDestroyed() || settings.desktopLayer === false) return;
  if (!pinToDesktop.logged) { pinToDesktop.logged = true; log("pin to desktop", { helper: !!helper }); }
  const handle = win.getNativeWindowHandle();
  const hwnd = handle.length >= 8 ? handle.readBigUInt64LE(0) : BigInt(handle.readUInt32LE(0));
  helperSend(`pin ${hwnd}`);
}

/* ───────── 省電：螢幕鎖定、睡眠時小組件停止更新 ───────── */
function setPaused(paused) {
  sendToKind(null, "widget:paused", paused);
  if (widgetsPaused === paused) return;
  widgetsPaused = paused;
  if (musicShown) helperSend(paused ? "media off" : "media on");
  if (!paused) spPoll(1000);
}

/* ───────── 圓角毛玻璃：把模糊的桌布貼在小組件後面 ───────── */
let wallInfo = null;
let wallPrint = "";

async function refreshWallpaper(force = false) {
  if (process.platform !== "win32") return;
  const fp = wallpaper.fingerprint();
  if (!force && fp === wallPrint) return;
  wallPrint = fp;
  wallInfo = await wallpaper.readWallpaper().catch(() => null);
  sendHostInit();
}

function rebuildWidgets() {
  sendLayout();
}

// 疊放改了：重新排版就好
function syncStacks() {
  sendLayout();
  syncPods();
}
function removeStack(key) {
  settings.stacks = (settings.stacks || []).filter((st) => `stack:${st.id}` !== key);
  delete settings.positions[key];
  saveSettings();
  sendLayout();
  syncPods();
}

// 手動重新整理：重新抓日曆，再把小組件視窗整個重新載入（天氣、Pinterest、音樂…都會重新抓一次）。
// 給「剛開機還沒連上網路，小組件一直空白」這種情況用
function reloadWidgets() {
  log("reload widgets (tray)");
  calendar.refresh().catch(() => {});
  if (!hostWin || hostWin.isDestroyed()) return createHost();
  hostWin.webContents.reloadIgnoringCache();
  hostWin.showInactive();
  pinToDesktop(hostWin);
}

function showAllWidgets() {
  if (!hostWin || hostWin.isDestroyed()) return createHost();
  hostWin.showInactive();
  pinToDesktop(hostWin);
}

/* ───────── 藍牙通知 ─────────
   卡片：像 iPhone 連 AirPods，從螢幕上方中間滑下來的大卡片，產品會慢慢轉（預設）
   瀏海：像 MacBook，從螢幕正上方中間掉下來 */
const POPUP_SIZE = { card: { w: 400, h: 440 }, notch: { w: 520, h: 140 } }; // 視窗大小（畫面本身比較小，動畫在視窗裡面跑）
const popupShape = () => settings.popupShape === "notch" ? "notch" : "card";
// 通知視窗在主螢幕上的位置：都在上方中間；瀏海貼著螢幕邊，卡片避開放在上方的工作列
function popupBox() {
  const { bounds: b, workArea: a } = screen.getPrimaryDisplay(), { w, h } = POPUP_SIZE[popupShape()];
  return { x: Math.round(b.x + (b.width - w) / 2), y: popupShape() === "card" ? a.y : b.y, width: w, height: h };
}
let popup = null;
let popupDevice = null;
let popupTimer = null;

// 通知視窗：要通知時才建，收起來 1 分鐘沒有新通知就整個關掉（省一個常駐的畫面程序，大約 40～90 MB）
// 建好、畫完（完全透明）才顯示，再等一下才讓瀏海動，Windows 視窗的淡入動畫就不會閃一塊灰色
let popupReady = false;
let popupKill = null;
function ensurePopup() {
  if (popup && !popup.isDestroyed()) return popup;
  popupReady = false;
  popup = new BrowserWindow({
    ...popupBox(),
    transparent: true, frame: false, backgroundColor: "#00000000",
    resizable: false, movable: false, maximizable: false, minimizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: true, focusable: false, hasShadow: false, show: false,
    webPreferences: { preload: path.join(__dirname, "preload.js"), sandbox: true, backgroundThrottling: false, spellcheck: false },
  });
  popup.setAlwaysOnTop(true, "screen-saver");
  popup.setIgnoreMouseEvents(true, { forward: true }); // 透明的地方點得穿，滑到瀏海上才接收
  popup.loadFile(path.join(__dirname, "renderer", "popup.html"));
  popup.webContents.once("did-finish-load", () => {
    if (!popup || popup.isDestroyed()) return;
    log("popup window ready");
    popup.showInactive();
    setTimeout(() => {
      if (!popup || popup.isDestroyed()) return;
      popupReady = true;
      sendPopup();
    }, 150);
  });
  popup.webContents.on("did-fail-load", (_e, code, desc) => log("popup load failed", code, desc));
  popup.webContents.on("render-process-gone", (_e, d) => log("popup renderer gone", d));
  { const win = popup; popup.on("closed", () => { if (popup === win) { popup = null; popupReady = popupOnScreen = false; } }); }
  return popup;
}

function placePopup() {
  if (!popup || popup.isDestroyed()) return;
  const { x, y } = popupBox(); // 換過螢幕也對齊主螢幕
  const [cx, cy] = popup.getPosition();
  if (cx !== x || cy !== y) popup.setPosition(x, y); // 位置沒變就不要動視窗（動視窗會讓動畫頓一下）
}

// ───── 小組件背景＋Windows 深淺色 ─────
// 「自動／透明／不同色調」會跟著 Windows 的深色、淺色模式換（像 iPhone 的主畫面）。
// app 自己把 nativeTheme 固定成深色（毛玻璃才會是深的），所以直接讀登錄檔的 AppsUseLightTheme
const BG_STYLES = ["auto", "clear", "glass", "dark", "light", "tinted"];
const CLEAR_TONES = ["auto", "light", "dark"];
let sysLight = false;
function readSysLight() {
  if (process.platform !== "win32") return;
  require("child_process").execFile("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", "/v", "AppsUseLightTheme"], { windowsHide: true }, (err, out) => {
    if (err) return;
    const light = /AppsUseLightTheme\s+REG_DWORD\s+0x0*1\b/i.test(String(out));
    if (light === sysLight) return;
    sysLight = light;
    log("system theme", light ? "light" : "dark");
    managerWin?.webContents.send("mgr:refresh");
    sendToKind(null, "glass:background", bgPayload());
  });
}
const bgPayload = () => ({
  style: BG_STYLES.includes(settings.background) ? settings.background : "glass",
  light: sysLight,
  clearTone: CLEAR_TONES.includes(settings.clearTone) ? settings.clearTone : "auto",
});
// 小組件現在是不是淺色的（通知沒選樣式時跟著它）
const bgLight = () => settings.background === "light" || (sysLight && ["auto", "clear", "glass", "tinted"].includes(settings.background));

// 通知樣式：設定裡選的「透明／黑／白」；沒選過就跟著小組件背景，未主動選透明時只用桌布，不新增螢幕擷取
const POPUP_THEMES = ["glass", "smoke", "dark", "light"];
// 卡片沒選過就是白色（跟 iPhone 一樣）；兩種外型的顏色分開記
const popupTheme = () => popupShape() === "card" ? (POPUP_THEMES.includes(settings.cardStyle) ? settings.cardStyle : "light")
  : POPUP_THEMES.includes(settings.popupStyle) ? settings.popupStyle
  : ["glass", "clear"].includes(settings.background) ? "glass" : bgLight() ? "light" : "dark";
// 透明（玻璃）：跟小組件一樣，把桌布在通知後面的那一塊拿來模糊。算出桌布在通知視窗裡的位置和大小
function popupGlass() {
  if (!wallInfo) return null;
  if (wallInfo.mode === "color") return { color: wallInfo.color };
  const d = screen.getPrimaryDisplay(), area = d.bounds;
  const iw = wallInfo.width / d.scaleFactor, ih = wallInfo.height / d.scaleFactor;
  let w = area.width, h = area.height;
  if (wallInfo.mode === "fit") { const k = Math.min(area.width / iw, area.height / ih); w = iw * k; h = ih * k; }
  else if (wallInfo.mode === "center" || wallInfo.mode === "tile") { w = iw; h = ih; }
  else if (wallInfo.mode !== "stretch") { const k = Math.max(area.width / iw, area.height / ih); w = iw * k; h = ih * k; }
  const tile = wallInfo.mode === "tile";
  const wx = tile ? area.x : area.x + (area.width - w) / 2, wy = tile ? area.y : area.y + (area.height - h) / 2;
  const { x: px, y: py } = popupBox(); // 通知視窗的位置
  return { url: wallInfo.url, w, h, x: wx - px, y: wy - py, tile };
}
// 通知後面真正的畫面：通知後面常常是瀏覽器之類的視窗，不是桌布，拿桌布來模糊顏色會對不上。
// 所以通知跳出來之前，先截一小塊通知後面的螢幕（反正要模糊，縮成 1/4 就夠）
let behindShot = null, popupCapturing = null, shotSeq = 0;
let popupOnScreen = false; // 卡片還在畫面上（包含正在收）：這時截圖會截到卡片自己
async function captureBehind() {
  const d = screen.getPrimaryDisplay(), b = d.bounds, M = 40, k = 0.25;
  const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: Math.round(b.width * k), height: Math.round(b.height * k) } });
  const src = sources.find((s) => String(s.display_id) === String(d.id)) || sources[0];
  const img = src?.thumbnail;
  if (!img || img.isEmpty()) return null;
  const sz = img.getSize(), kx = sz.width / b.width, ky = sz.height / b.height;
  // 通知視窗外圍多截 M，超出螢幕的部分不要
  const box = popupBox(), px = box.x - b.x, py = box.y - b.y;
  const x0 = Math.max(0, px - M), y0 = Math.max(0, py - M);
  const x1 = Math.min(b.width, px + box.width + M), y1 = Math.min(b.height, py + box.height + M);
  const crop = img.crop({ x: Math.round(x0 * kx), y: Math.round(y0 * ky), width: Math.round((x1 - x0) * kx), height: Math.round((y1 - y0) * ky) });
  return { id: ++shotSeq, url: crop.toDataURL(), w: x1 - x0, h: y1 - y0, x: x0 - px, y: y0 - py };
}
// 截圖最多等 0.5 秒，太慢（或失敗）就用桌布，通知不會因為截不到而出不來
const captureOrNothing = () => Promise.race([
  captureBehind().catch((err) => { log("popup capture failed", String(err)); return null; }),
  new Promise((r) => setTimeout(() => r(null), 500)),
]);
const popupPayload = (d) => {
  const theme = popupTheme();
  const glass = theme === "glass" ? behindShot || popupGlass() : theme === "smoke" ? popupGlass() : null;
  return { ...d, last: d.left !== undefined ? settings.inzoneLast : undefined, name: notificationName(d), shape: popupShape(), theme, tint: settings.tint, glass, artwork: settings.bluetooth.artwork[d.id], pic: devicePics.forName(d.name) };
};
// 把目前的通知送給畫面（通知視窗準備好、截圖也好了才送；兩邊誰後完成誰送）
function sendPopup() {
  if (!popupDevice || !popupReady || popupCapturing || !popup || popup.isDestroyed()) return;
  placePopup();
  popup.setAlwaysOnTop(true, "screen-saver"); // 全螢幕程式之後也要在最上面
  popupOnScreen = true;
  popup.webContents.send("popup:device", popupPayload(popupDevice));
}
function showPopup(device) {
  if (!notificationKind(device)) return;
  log("popup", device?.name, { exists: !!(popup && !popup.isDestroyed()), ready: popupReady });
  // 上一個通知還在畫面上：後面那塊會截到通知自己，沿用上一張截圖（上次沒截到就用桌布）
  const stillOpen = popupOnScreen && !!popup && !popup.isDestroyed();
  popupDevice = device;
  clearTimeout(popupTimer);
  clearTimeout(popupKill);
  ensurePopup();
  if ((popupShape() === "card" ? settings.cardStyle : settings.popupStyle) === "glass" && !stillOpen) {
    behindShot = null;
    const cap = popupCapturing = captureOrNothing().then((g) => {
      if (popupCapturing !== cap) return;
      behindShot = g;
      popupCapturing = null;
      sendPopup();
    });
  } else sendPopup();
  popupTimer = setTimeout(hidePopup, 15000); // 保險：畫面自己收不起來時
}

function hidePopup() {
  clearTimeout(popupTimer);
  popupDevice = popupCapturing = null;
  setTimeout(() => { if (!popupDevice) { popupOnScreen = false; behindShot = null; } }, 1200); // 等收起來的動畫跑完
  if (popup && !popup.isDestroyed()) {
    popup.setIgnoreMouseEvents(true, { forward: true });
    popup.webContents.send("popup:close");
  }
  schedulePopupKill();
}
// 收起來 1 分鐘都沒有新通知：把通知視窗整個關掉，下次要用再建
function schedulePopupKill() {
  clearTimeout(popupKill);
  popupKill = setTimeout(() => { if (!popupDevice && popup && !popup.isDestroyed()) popup.destroy(); }, 60000);
}

// 產品旋轉動畫的檔案（只給 renderer/spin 裡的）
ipcMain.handle("spin:load", (_e, file) => {
  if (!/^spin\/\w+\.ivf$/.test(file)) throw new Error("bad spin file");
  return fs.promises.readFile(path.join(__dirname, "renderer", file));
});
// 動畫播完記一筆：畫了幾格、等了幾次，之後說卡才有數字可以查
ipcMain.on("spin:stats", (_e, s) => log("popup spin", { drawn: Number(s?.drawn), held: Number(s?.held), late: Number(s?.late) }));
ipcMain.on("popup:mouse", (_e, inside) => popup?.setIgnoreMouseEvents(!inside, { forward: true }));

/* ───────── 背景小幫手（一個程式負責藍牙、正在播放、固定到桌面）───────── */
// 平常用 C# 寫的 glass-helper.exe（原始碼在 helper/，很省記憶體）；它打不開或一直掛掉，就改用舊的
// helper.ps1（PowerShell 光打開就要快 100 MB）。兩個的輸入輸出完全一樣：
// 會回報「bt <json>」「pods <json>」「media <json>」…，也接受「pin <hwnd>」…
let helper = null;
let devices = [];
let firstSnapshot = true;
const pendingHelper = []; // 小幫手還沒準備好時先排隊

// 小幫手卡住（例如讀某個藍牙裝置一直沒回應）時，小組件會一直顯示舊的裝置清單。
// 小幫手每 8 秒會回報一次「還活著」；超過 60 秒沒聽到就重開它
let helperAlive = 0;
let helperMem = null; // { mb, priv }：小幫手每次心跳回報自己用了多少記憶體
setInterval(() => {
  if (!helper || Date.now() - helperAlive < 60000) return;
  log("helper silent for 60 s, restarting");
  try { helper.kill(); } catch {}
}, 20000);

const HELPER_EXE = path.join(__dirname, "helper", "bin", "glass-helper.exe").replace("app.asar", "app.asar.unpacked");
let helperExeFails = 0; // C# 版連續幾次開沒多久（10 分鐘內）就掛掉；3 次就改用 PowerShell 版，直到重開程式

function startHelper() {
  if (process.platform !== "win32") return;
  helperAlive = Date.now();
  helperMem = null;
  const useExe = helperExeFails < 3 && fs.existsSync(HELPER_EXE); // 用 npm start 開發、沒編譯過的話就沒有 exe
  const startedAt = Date.now();
  if (useExe) {
    // 被 Windows 擋下來時，spawn 可能直接丟出錯誤
    try { helper = spawn(HELPER_EXE, [], { windowsHide: true }); }
    catch (e) { log("helper exe blocked, falls back to ps1", e.message); helperExeFails = 3; return startHelper(); }
  } else {
    const script = path.join(__dirname, "helper.ps1").replace("app.asar", "app.asar.unpacked");
    helper = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script], { windowsHide: true });
  }
  log("helper started", useExe ? "exe" : "ps1");
  helper.stdin.on("error", () => {}); // 小幫手剛好掛掉時寫不進去，等下面重開就好
  for (const line of pendingHelper.splice(0)) helper.stdin.write(line + "\n");
  let buf = "";
  helper.stdout.setEncoding("utf8");
  helper.stdout.on("data", (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).replace(/^﻿/, "").trim(); // PowerShell 有時會在最前面加 BOM
      buf = buf.slice(i + 1);
      const sp = line.indexOf(" ");
      if (sp < 0) continue;
      let data;
      try { data = JSON.parse(line.slice(sp + 1)); } catch { continue; }
      const kind = line.slice(0, sp);
      if (!reported.has(kind)) { reported.add(kind); log("helper first", kind, Array.isArray(data) ? data.length : "?"); }
      helperAlive = Date.now();
      if (kind === "hb" && data.priv) helperMem = data;
      else if (kind === "bt" && Array.isArray(data)) handleDevices(data);
      else if (kind === "inzone") handleInzone(data);
      else if (kind === "pods" && data && typeof data === "object") handlePods(data);
      else if (kind === "media" && data && typeof data === "object") handleMedia(data);
      else if (kind === "mart" && data && typeof data === "object") handleMediaArt(data);
      else if (kind === "arp" && data) { arpWaiting.get(data.ip)?.(data.mac); arpWaiting.delete(data.ip); }
    }
  });
  helper.stderr.on("data", (d) => log("helper stderr", String(d).slice(0, 500)));
  let reported = new Set();
  const proc = helper;
  const gone = (why) => {
    if (helper !== proc) return; // 已經換成新的小幫手了
    log("helper exit", why);
    helper = null;
    if (Date.now() - startedAt > 600000) helperExeFails = 0;
    if (useExe && !app.isQuitting && ++helperExeFails === 3) log("helper falls back to ps1");
    if (!app.isQuitting) setTimeout(() => { if (!helper) { startHelper(); syncPods(); if (hostWin) pinToDesktop(hostWin); } }, 5000); // 掛掉就重開
  };
  proc.on("exit", gone);
  proc.on("error", (e) => { if (!proc.pid) gone(e.message); }); // 根本打不開（例如被防毒軟體擋住）
}

// 這個區域網路 IP 現在有沒有人在用？→ { alive, mac }
// 問 ARP（「這個 IP 是誰？」）最準，手機螢幕關著通常也會回答；只有 C# 小幫手會問，
// 用 PowerShell 備用版時改成連連看 iPhone／iPad 固定開著的連接埠（連得上或被拒絕都代表在）
const arpWaiting = new Map(); // ip → 收到答案時要叫誰
async function probeLan(ip) {
  if (net4.isIPv4(ip) && helper?.spawnfile === HELPER_EXE) {
    const mac = await new Promise((resolve) => {
      const prev = arpWaiting.get(ip); // 同一時間的同來源查詢共用結果
      arpWaiting.set(ip, (m) => { prev?.(m); resolve(m); });
      if (!prev) helperSend(`arp ${ip}`);
      setTimeout(() => resolve(undefined), 10000);
    });
    if (mac !== undefined) return { alive: !!mac, mac };
    arpWaiting.delete(ip);
  }
  return new Promise((resolve) => {
    const s = net4.connect({ host: ip, port: 62078, timeout: 3000 });
    const done = (alive) => { s.destroy(); resolve({ alive, mac: null }); };
    s.on("connect", () => done(true));
    s.on("timeout", () => done(false));
    s.on("error", (e) => done(e.code === "ECONNREFUSED"));
  });
}

function helperSend(line) {
  if (helper && helper.stdin.writable) helper.stdin.write(line + "\n");
  else if (pendingHelper.length < 20) pendingHelper.push(line);
}

/* ───────── 正在播放（只看 Spotify：電腦上的 Spotify App，或登入的 Spotify 帳號） ───────── */
// 小幫手讀 Windows 的媒體工作階段：歌名、歌手、封面、播放狀態、進度，不用登入 Spotify
let media = null;      // { key, app, title, artist, album, playing, pos, dur, upd, canPrev, canNext }
let mediaArt = null;   // { key, art }：封面（data: 網址），換歌才會更新
let spNow = null;      // 有登入 Spotify：帳號現在在播的（電腦、手機、喇叭都算），封面和歌名是 Spotify 給的
const isSpotifyApp = (m) => /spotify/i.test(m?.app || "");
// 只顯示 Spotify（YouTube、瀏覽器之類的別的播放器不管）。電腦上的 Spotify 和 Spotify 帳號的，挑一個顯示：
//   電腦上的 Spotify 跟帳號是同一首 → 用電腦的（進度、按鈕最即時），封面用 Spotify 的
//   電腦上沒在播、帳號在別的裝置播 → 顯示那台裝置在播的（按鈕走 Spotify 帳號）
const mediaState = () => {
  const loc = media && !media.none && media.title && isSpotifyApp(media)
    ? { ...media, art: mediaArt && mediaArt.key === media.key ? mediaArt.art : null } : null;
  const sp = spNow;
  if (loc && sp && isSpotifyApp(loc) && same(norm(loc.title), norm(sp.title))) return { ...loc, art: sp.art || loc.art, uri: sp.uri };
  if (loc && (loc.playing || !sp?.playing)) return loc;
  if (sp) return { ...sp, key: `sp:${sp.id}`, app: "spotify", remote: true, canPrev: true, canNext: true };
  return { none: true };
};
function handleMedia(d) {
  const changed = !media || media.key !== d.key;
  media = d;
  sendToKind("music", "media", mediaState());
  if (changed && isSpotifyApp(d)) spPoll(800); // 電腦上的 Spotify 換歌了 → 馬上問帳號拿封面
  // 沒登入 Spotify、Windows 也沒給封面 → 2.5 秒後改用歌名＋歌手去 Apple 的公開音樂搜尋找
  if (changed && d.key && d.title && isSpotifyApp(d)) {
    clearTimeout(artLookupTimer);
    artLookupTimer = setTimeout(() => { if (media?.key === d.key && mediaArt?.key !== d.key && !mediaState().art) lookupArt(d); }, 2500);
  }
}

// 每幾秒問一次 Spotify（它不會主動通知）：在播放 4 秒、沒在播 15 秒；小組件沒顯示或螢幕鎖定就停
let spTimer = null, musicShown = false, widgetsPaused = false;
function spPoll(delay) { clearTimeout(spTimer); spTimer = setTimeout(spTick, delay); }
async function spTick() {
  if (widgetsPaused || !musicShown || !spotify.isLoggedIn()) {
    if (spNow) { spNow = null; sendToKind("music", "media", mediaState()); }
    return; // 重新顯示、解鎖、登入時會再開始
  }
  const before = spNow;
  spNow = await spotify.nowPlaying().catch(() => null);
  // 換歌、播放／暫停、或進度跳了（拖進度條）才通知小組件
  const drift = (m) => m.pos + (m.playing ? (Date.now() - m.upd) / 1000 : 0);
  if (!before !== !spNow || (spNow && (spNow.id !== before.id || spNow.playing !== before.playing || Math.abs(drift(before) - spNow.pos) > 3))) {
    sendToKind("music", "media", mediaState());
  }
  spPoll(spNow?.playing ? 4000 : 15000);
}
function handleMediaArt(d) {
  if (!d.art) return;
  log("media art from windows", d.key, Math.round(d.art.length / 1024) + "KB");
  mediaArt = d;
  if (media && media.key === d.key) sendToKind("music", "media", mediaState());
}

// 用 iTunes 搜尋找封面：歌手要對、歌名（或專輯）要對才用，找不到就算了，不放錯的
let artLookupTimer = null;
const artCache = new ArtCache(60, 3 * 1024 * 1024); // key → data: 網址（null = 找過了沒有）
const norm = (x) => String(x || "").toLowerCase().normalize("NFKC").replace(/\(.*?\)|\[.*?\]|- .*$|feat\..*$/g, "").replace(/[^\p{L}\p{N}]+/gu, "");
// 歌名一樣，或「繁簡體不一樣」的一樣：播放器給「虛拟」，Apple 台灣區叫「虛擬」、美國區叫「虚拟」。
// 長度一樣、而且至少一半的字位置相同就算同一首（中文歌名的繁簡差異通常只有幾個字）
function same(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const x = [...a], y = [...b];
  if (x.length !== y.length || x.length < 2 || !/\p{Script=Han}/u.test(a)) return false;
  return x.filter((ch, i) => ch === y[i]).length * 2 >= x.length;
}
async function itunes(term, entity, country) {
  const u = `https://itunes.apple.com/search?media=music&entity=${entity}&limit=50&country=${country}&term=${encodeURIComponent(term)}`;
  const r = await fetch(u, { signal: AbortSignal.timeout(8000) });
  return r.ok ? (await r.json()).results || [] : [];
}
async function lookupArt(m) {
  if (artCache.has(m.key)) { const art = artCache.get(m.key); if (art) handleMediaArt({ key: m.key, art }); return; }
  let found = null;
  try {
    const artist = norm(m.artist), title = norm(m.title), album = norm(m.album);
    const artistOk = (r) => artist && (norm(r.artistName).includes(artist) || artist.includes(norm(r.artistName)));
    const albumOk = (r) => album && artistOk(r) && same(norm(r.collectionName), album);
    // 先找台灣區（中文歌）再找美國區；同一首歌對不到就用同一張專輯的封面
    for (const c of ["TW", "US"]) {
      const songs = await itunes(`${m.artist} ${m.title}`, "song", c);
      found = songs.find((r) => artistOk(r) && norm(r.trackName) === title) || songs.find(albumOk)
        || songs.find((r) => artistOk(r) && same(norm(r.trackName), title));
      if (!found && album) found = (await itunes(`${m.artist} ${m.album}`, "song", c)).find(albumOk);
      if (found) break;
    }
    if (found?.artworkUrl100) {
      const r = await fetch(found.artworkUrl100.replace(/\/\d+x\d+bb\./, "/300x300bb."), { signal: AbortSignal.timeout(8000) });
      const art = await imageData(r);
      if (art) {
        artCache.set(m.key, art);
        log("media art from itunes", m.key);
        if (mediaArt?.key !== m.key) handleMediaArt({ key: m.key, art });
        return;
      }
    }
    artCache.set(m.key, null);
    log("media art not found", m.key, "album:", m.album || "-");
  } catch (e) { log("media art lookup failed", String(e)); }
}
ipcMain.handle("media:get", () => mediaState());
ipcMain.handle("media:cmd", async (_e, cmd) => {
  if (!["toggle", "play", "pause", "next", "prev"].includes(cmd)) return;
  const st = mediaState();
  if (!st.remote) return helperSend(`media ${cmd}`);
  // 在別的裝置播：用 Spotify 帳號控制，按完馬上再問一次狀態
  const r = await spotify.control(cmd === "toggle" ? (st.playing ? "pause" : "play") : cmd);
  spPoll(r.ok ? 700 : 0);
  return r;
});
ipcMain.handle("media:open", () => shell.openExternal("spotify:").catch(() => shell.openExternal("https://open.spotify.com/")));
// 點常聽清單的某一格：在 Spotify 裡打開那首歌／歌手／播放清單（只接受 spotify: 開頭的網址）
ipcMain.handle("media:openUri", (_e, uri) => {
  const m = /^spotify:(track|artist|playlist|album):([A-Za-z0-9]{10,40})$/.exec(String(uri));
  if (m) shell.openExternal(uri).catch(() => shell.openExternal(`https://open.spotify.com/${m[1]}/${m[2]}`));
});

// 有些裝置（iPhone、部分耳機）在 Windows 裡會出現兩筆：傳統藍牙＋低功耗藍牙，合併成一筆
function mergeSameDevice(list) {
  const byName = new Map();
  for (const d of list) {
    const name = String(d.name).trim().toLowerCase();
    // 同型號的手把共用名稱，每一支仍有自己的連線、電量與通知圖示。
    const useId = d.id === "USB-INZONEBUDS" || isControllerName(name);
    const key = d.id && useId ? "id:" + d.id : "name:" + name;
    const prev = byName.get(key);
    if (!prev) { byName.set(key, { ...d }); continue; }
    prev.connected = prev.connected || d.connected;
    if (prev.battery == null) prev.battery = d.battery;
    prev.cod = prev.cod || d.cod;
    prev.le = prev.le || d.le;
  }
  return [...byName.values()];
}

function isControllerName(name) { return /dualsense|wireless controller/i.test(name); }

const lowAlerted = new Set();

// 低功耗藍牙（手機、很多鍵盤滑鼠）閒置時會短暫斷線再自己連回來。
// 為了不要一直跳通知：
//   1. 斷線要持續 45 秒以上才算真的斷線（中間連回來就當作一直連著）
//   2. 同一台裝置的「已連線」通知，3 分鐘內最多一次
const DISCONNECT_GRACE = 45 * 1000;
const NOTIFY_COOLDOWN = 3 * 60 * 1000;
const lastSeen = new Map();     // 裝置 id → 最後一次看到「連著」的時間
const lastBattery = new Map();  // 裝置 id → 最後讀到的電量（短暫斷線時沿用）
const lastNotified = new Map(); // 裝置 id → 上次跳「已連線」通知的時間
let rawDevices = [];
let lastBroadcast = "";

// AirPods 沒連這台電腦時，從它們的藍牙廣播讀到的電量（小幫手的 pods）
let pods = null; // { name, left, right, case, chargeLeft, chargeRight, chargeCase, model, at }
const PODS_SHOW_MS = 3 * 3600e3; // 3 小時沒聽到就不顯示
function handlePods(p) {
  if (!settings.batteryWidget.nearbyPods) return; // 剛關掉時，小幫手可能還有一筆在路上
  if (!pods || pods.model !== p.model) log("airpods seen", p.name, "model 0x" + Number(p.model).toString(16));
  pods = { ...p, at: Date.now() };
  if (!firstSnapshot) evaluateDevices(); // 藍牙清單第一次到之前先不算（不然開程式時會亂跳連線通知）
}
// 跟 iPhone 一樣分兩列：耳機（左右耳比較低的那個）、充電盒
function podsDevices(now, list) {
  if (!pods || now - pods.at > PODS_SHOW_MS) return [];
  // AirPods 真的連在這台電腦上、而且 Windows 讀得到電量，就用那個，不重複顯示
  if (list.some((d) => d.connected && d.battery != null && /airpods/i.test(d.name))) return [];
  const buds = [pods.left, pods.right].filter((v) => v != null);
  const out = [];
  const base = { connected: true, passive: true, cod: null, le: true };
  if (buds.length) out.push({ ...base, id: "airpods-adv", name: pods.name, battery: Math.min(...buds), charging: !!(pods.chargeLeft || pods.chargeRight) });
  if (pods.case != null) out.push({ ...base, id: "airpods-adv-case", name: pods.name + " 充電盒", battery: pods.case, charging: !!pods.chargeCase });
  return out;
}

// 捷徑傳來的（有開才有）：藍牙連著的就補上比較新的電量和充電狀態；沒連藍牙但人還在家的也要顯示，離開家就不顯示
function mergePushed(list, pushed) {
  for (const p of pushed) {
    const bt = list.find((d) => d.connected && p.re.test(d.name));
    if (bt) {
      if (p.freshLevel != null || bt.battery == null) bt.reportedAt = p.at;
      bt.battery = p.freshLevel ?? bt.battery ?? p.level;
      if (p.freshCharging != null) bt.charging = p.freshCharging;
    } else if (p.present) {
      const now = { connected: true, passive: true, battery: p.level, charging: !!p.charging, reportedAt: p.at };
      // 這次開程式後連過藍牙的話沿用那一台（名字、排序、隱藏設定才會一樣）
      const known = list.filter((d) => p.re.test(d.name) && lastSeen.has(d.id)).sort((a, b) => lastSeen.get(b.id) - lastSeen.get(a.id))[0];
      if (known) Object.assign(known, now);
      else list.push({ id: `push-${p.kind}`, name: p.name, cod: null, le: true, ...now });
    }
  }
}

// USB 音訊端點在耳機收起時依然存在。電量只採用接收器本次能確認的左右耳及盒子。
let inzoneLevels = null;
let initialInzone = false;
// 在管理程式關掉通知、或整台移除的裝置
const isMuted = (id) => !!(settings.bluetooth.muted[id] || settings.batteryWidget.removed[id]);
function handleInzone(values) {
  const previous = devices.find(d => d.id === "USB-INZONEBUDS");
  const sides = (v) => Array.isArray(v) ? v.map((n) => n == null ? "-" : "on").join() : "none";
  if (sides(values) !== sides(inzoneLevels)) log("inzone left,right,case", JSON.stringify(values)); // 左右耳判斷不對時可以查
  inzoneLevels = values;
  // 放在盒子裡的那一耳接收器讀不到，記住它最後的電量給通知用（關掉程式再開也還在）
  const last = settings.inzoneLast || [null, null];
  const now = [0, 1].map((i) => Number.isInteger(values?.[i]) ? values[i] : last[i] ?? null);
  if (now.join() !== last.join()) { settings.inzoneLast = now; saveSettings(); }
  if (firstSnapshot) return;
  evaluateDevices();
  if (initialInzone) { initialInzone = false; return; }
  const buds = devices.find(d => d.id === "USB-INZONEBUDS");
  if (!buds?.connected || !settings.bluetooth.notifyConnect || isMuted(buds.id)) return;
  const left = buds.left != null && previous?.left == null;
  const right = buds.right != null && previous?.right == null;
  if (left || right) showPopup({ ...buds, joined: left && right ? "左右耳" : left ? "左耳" : "右耳" });
}

function addInzoneBattery(list, values) {
  const usb = list.find(d => d.id === "USB-INZONEBUDS");
  if (!usb) return;
  const [left, right, box] = Array.isArray(values) ? values : [];
  const valid = n => Number.isInteger(n) && n >= 0 && n <= 100;
  const active = [left, right].filter(valid);
  usb.connected = active.length > 0;
  usb.battery = active.length ? Math.min(...active) : null;
  usb.left = valid(left) ? left : null;
  usb.right = valid(right) ? right : null;
  usb.passive = true;
  usb.box = valid(box) ? box : null; // 通知卡片右邊的充電盒
  if (valid(box)) list.push({
    id: "USB-INZONEBUDS-case", name: "INZONE Buds 充電盒", connected: true, passive: true, battery: box,
  });
}

function handleDevices(raw) {
  const hasBuds = raw.some(d => d.id === "USB-INZONEBUDS");
  if (!hasBuds) inzoneLevels = null;
  if (firstSnapshot || !hasBuds) initialInzone = firstSnapshot && hasBuds;
  rawDevices = mergeSameDevice(raw);
  evaluateDevices();
}

// 電量小組件的順序（跟 iPhone 一樣，最近用的在前面）：記住每台最近一次連上、或捷徑回報的時間
// 剛開程式的 30 秒內，裝置是陸續被找到的，不是剛連上，沿用上次記的時間
const STARTUP_MS = 30e3;
let recentFrom = 0;
function stampRecent(next, previous, now, recent) {
  recentFrom ||= now;
  const was = new Set(previous.filter((d) => d.connected).map((d) => d.id));
  let changed = false;
  for (const d of next) {
    if (!d.connected) continue;
    const old = recent[d.id] || 0;
    let at = Math.max(old, d.reportedAt || 0);
    if (!was.has(d.id) && now - recentFrom > STARTUP_MS) at = now;
    if (at !== old) { recent[d.id] = at; changed = true; }
    d.since = at;
  }
  return changed;
}

function evaluateDevices() {
  const now = Date.now();
  for (const d of rawDevices) {
    if (d.connected) lastSeen.set(d.id, now);
    if (d.battery != null) lastBattery.set(d.id, d.battery);
    else if (isControllerName(d.name)) lastBattery.delete(d.id);
  }
  const next = rawDevices.map((d) => {
    const connected = d.connected || now - (lastSeen.get(d.id) ?? -Infinity) < DISCONNECT_GRACE;
    return { ...d, connected, battery: d.battery ?? (connected ? lastBattery.get(d.id) ?? null : null) };
  });
  addInzoneBattery(next, inzoneLevels);
  mergePushed(next, phonePush.list());
  next.push(...podsDevices(now, next));
  if (stampRecent(next, devices, now, (settings.batteryWidget.recent ||= {}))) saveSettings();

  const wasConnected = new Set(devices.filter((d) => d.connected && !d.passive).map((d) => d.id));
  devices = next;
  const json = JSON.stringify(devices);
  if (json !== lastBroadcast) { lastBroadcast = json; broadcast("devices", devices); }
  // 連線中的裝置有變就記一筆（之後「小組件少了某台」比較好查）
  const connKey = next.filter((d) => d.connected).map((d) => `${d.name}${d.battery != null ? " " + d.battery + "%" : ""}`).sort().join(" | ");
  const connIds = next.filter((d) => d.connected).map((d) => d.id).sort().join(",");
  if (connIds !== evaluateDevices.lastIds) { evaluateDevices.lastIds = connIds; log("connected", connKey); }

  const first = firstSnapshot;
  firstSnapshot = false;
  const bt = settings.bluetooth;
  for (const d of next) {
    const kind = notificationKind(d);
    if (d.passive || !kind) continue; // 廣播讀到的 AirPods、捷徑回報的裝置不跳連線／低電量通知（它們沒用藍牙連這台電腦）
    const muted = isMuted(d.id);
    // 真的新連上的裝置 → 跳通知（開程式前就連著的不跳）
    if (!first && d.connected && !wasConnected.has(d.id)) {
      const recently = now - (lastNotified.get(d.id) ?? -Infinity) < NOTIFY_COOLDOWN;
      if (bt.notifyConnect && !muted && !recently) { lastNotified.set(d.id, now); showPopup(d); }
    }

    // 電量低 → 跳一次提醒，充回門檻 +5% 以上才會再提醒
    if (d.connected && d.battery != null && d.battery <= bt.lowThreshold && !lowAlerted.has(d.id)) {
      lowAlerted.add(d.id);
      if (bt.notifyLow && !muted && kind !== "inzone") showPopup({ ...d, alert: "low" });
    } else if (d.battery != null && d.battery > bt.lowThreshold + 5) {
      lowAlerted.delete(d.id);
    }

    // 通知還開著時，電量晚一點才讀到就順便更新
    if (popupDevice && !popupDevice.preview && d.id === popupDevice.id && popupReady && popup && !popup.isDestroyed()) {
      popupDevice = { ...d, alert: popupDevice.alert };
      popup.webContents.send("popup:device", popupPayload(popupDevice));
    }
  }
}
// 斷線 45 秒後要把狀態改成「未連線」，所以定時再檢查一次
setInterval(() => (rawDevices.length || pods) && !firstSnapshot && evaluateDevices(), 15 * 1000);

function broadcast(channel, data) {
  for (const w of [hostWin, managerWin]) if (w && !w.isDestroyed()) w.webContents.send(channel, data);
}

/* ───────── 管理程式視窗 ───────── */
let managerWin = null;
// Windows 11 22H2 以上才有 Mica / Acrylic 材質
const IS_WIN11 = process.platform === "win32" && Number(os.release().split(".")[2]) >= 22621;

function openManager(section) {
  if (managerWin && !managerWin.isDestroyed()) {
    if (managerWin.isMinimized()) managerWin.restore();
    managerWin.show();
    managerWin.focus();
    if (section) managerWin.webContents.send("mgr:goto", section);
    return;
  }
  managerWin = new BrowserWindow({
    width: 960, height: 680, minWidth: 820, minHeight: 520,
    title: "Glass Widgets",
    icon: path.join(__dirname, "assets", "icon.png"),
    show: false,
    titleBarStyle: "hidden",
    titleBarOverlay: { color: "#00000000", symbolColor: "#1d1d1f", height: 40 },
    backgroundColor: "#ffffff",
    webPreferences: { preload: path.join(__dirname, "preload.js"), sandbox: true },
  });
  managerWin.loadFile(path.join(__dirname, "renderer", "manager.html"), {
    query: { section: section || "" },
  });
  managerWin.once("ready-to-show", () => managerWin.show());
  managerWin.on("closed", () => (managerWin = null)); // 關掉視窗不會結束程式，小組件繼續在桌面
}

function setWidgetEnabled(kind, on) {
  settings.widgets[kind] = on;
  sendLayout();
  syncPods();
}
// AirPods 廣播監聽：設定有打開、而且電量小組件有顯示時才開（不然不用一直收藍牙廣播）
function syncPods() {
  const shownKind = (k) => settings.widgets[k] || (settings.stacks || []).some((st) => st.items.includes(k));
  helperSend(`pods ${settings.batteryWidget.nearbyPods && shownKind("battery") ? "on" : "off"}`);
  // 音樂小組件有顯示才去讀「正在播放」（沒顯示就不讀，省資源）
  const music = shownKind("music");
  if (!music) {
    media = mediaArt = spNow = null;
    clearTimeout(artLookupTimer);
    artCache.clear();
  }
  helperSend(`media ${music && !widgetsPaused ? "on" : "off"}`);
  if (music && !musicShown) spPoll(500);
  musicShown = music;
}

function managerState() {
  // 金鑰、密碼、登入資料不給畫面（畫面用不到）
  const { pinterest, calendar: _cal, spotify: _sp, hue: _hue, cwa: _cwa, phonePush: _push, matter: _matter, ...rest } = settings;
  return {
    sysLight,
    settings: { ...rest, positions: undefined },
    devices,
    autostart: app.getLoginItemSettings().openAtLogin,
    desktopLayer: settings.desktopLayer !== false,
    weatherSource: settings.weatherSource || "openmeteo",
    cwaHasKey: cwa.hasKey(),
    locate: locateInfo,
    version: showVersion(app.getVersion()),
    isWin11: IS_WIN11,
    dataFolder: app.getPath("userData"),
  };
}

ipcMain.handle("mgr:get", managerState);
ipcMain.handle("mgr:set", (_e, patch = {}) => {
  if (patch.widgets) for (const [k, v] of Object.entries(patch.widgets)) if (KINDS.includes(k)) setWidgetEnabled(k, !!v);
  // 現在只有「圓角毛玻璃」一種（Windows 毛玻璃沒辦法用在共用的大視窗上）
  if (patch.bluetooth) {
    const b = patch.bluetooth;
    if ("notifyConnect" in b) settings.bluetooth.notifyConnect = !!b.notifyConnect;
    if ("notifyLow" in b) settings.bluetooth.notifyLow = !!b.notifyLow;
    if ("lowThreshold" in b) settings.bluetooth.lowThreshold = Math.min(50, Math.max(5, Number(b.lowThreshold) || 20));
    if (b.artwork) for (const [id, art] of Object.entries(b.artwork)) {
      if (!devices.some(d => d.id === id && notificationKind(d) === "ps5")) continue;
      if (art === "") delete settings.bluetooth.artwork[id];
      else if (["dualsense", "dualsenseBlack"].includes(art)) settings.bluetooth.artwork[id] = art;
    }
    if (b.mute) for (const [id, m] of Object.entries(b.mute)) {
      if (m) settings.bluetooth.muted[id] = true; else delete settings.bluetooth.muted[id];
    }
  }
  if ("weatherAuto" in patch) {
    settings.weatherAuto = !!patch.weatherAuto;
    if (settings.weatherAuto) locateCity();
  }
  if (patch.city && typeof patch.city.lat === "number" && typeof patch.city.lon === "number") {
    settings.city = { name: String(patch.city.name || "").slice(0, 40), lat: patch.city.lat, lon: patch.city.lon };
    reloadKind("weather"); // 天氣小組件重新讀
  }
  if ("tint" in patch) setTint(patch.tint, false);
  if (Array.isArray(patch.stacks)) {
    settings.stacks = patch.stacks.slice(0, 10).map((st, i) => ({
      id: String(st.id || Date.now().toString(36) + i).replace(/[^\w-]/g, "").slice(0, 24) || `s${i}`,
      items: [...new Set((st.items || []).filter((k) => KINDS.includes(k)))].slice(0, 6),
      size: SIZES[st.size] ? st.size : "s",
      rotate: !!st.rotate,
      rotateSec: ROTATE_SECS.includes(Number(st.rotateSec)) ? Number(st.rotateSec) : 60,
    })).filter((st) => st.items.length > 0);
    syncStacks();
  }
  if (patch.batteryWidget) {
    const b = patch.batteryWidget;
    if (b.hide) for (const [id, h] of Object.entries(b.hide)) {
      if (h) settings.batteryWidget.hidden[id] = true; else delete settings.batteryWidget.hidden[id];
    }
    if (b.remove) for (const [id, name] of Object.entries(b.remove)) {
      if (name) settings.batteryWidget.removed[id] = String(name).slice(0, 80); else delete settings.batteryWidget.removed[id];
    }
    if (Array.isArray(b.order)) settings.batteryWidget.order = b.order.map(String).slice(0, 200);
    if (typeof b.nearbyPods === "boolean") {
      settings.batteryWidget.nearbyPods = b.nearbyPods;
      if (!b.nearbyPods) pods = null; // 關掉就馬上從小組件拿掉，不等 3 小時
      syncPods();
      if (!firstSnapshot) evaluateDevices();
    }
    broadcast("battery:prefs", settings.batteryWidget);
  }
  if (patch.sizes) for (const [k, v] of Object.entries(patch.sizes)) if (KINDS.includes(k)) setWidgetSize(k, v);
  if (Array.isArray(patch.worldClocks)) {
    const ok = (tz) => { try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; } };
    const list = patch.worldClocks.slice(0, 4)
      .map((c) => ({ name: String(c?.name || "").slice(0, 20), tz: String(c?.tz || "") }))
      .filter((c) => c.name && ok(c.tz));
    if (list.length === 4) { settings.worldClocks = list; sendHostInit(); }
  }
  if (Number.isFinite(patch.pinInterval)) {
    settings.pinInterval = Math.min(120, Math.max(10, Math.round(patch.pinInterval)));
    sendHostInit();
  }
  if (typeof patch.cwaKey === "string") cwa.setKey(patch.cwaKey);
  if (["openmeteo", "cwa"].includes(patch.weatherSource)) settings.weatherSource = patch.weatherSource;
  if (typeof patch.cwaKey === "string" || patch.weatherSource) reloadKind("weather");
  if (patch.fontWeight != null || typeof patch.boldText === "boolean") {
    if (patch.fontWeight != null) settings.fontWeight = fontWeightOf(patch.fontWeight);
    if (typeof patch.boldText === "boolean") settings.boldText = patch.boldText;
    sendToKind(null, "glass:font", widgetFontSettings());
  }
  if (POPUP_THEMES.includes(patch.popupStyle)) settings.popupStyle = patch.popupStyle;
  if (POPUP_THEMES.includes(patch.cardStyle)) settings.cardStyle = patch.cardStyle;
  if (["card", "notch"].includes(patch.popupShape) && patch.popupShape !== popupShape()) {
    settings.popupShape = patch.popupShape;
    // 兩種外型的視窗大小、位置不一樣：關掉，下次通知再用新的大小建
    clearTimeout(popupTimer);
    popupDevice = behindShot = popupCapturing = null;
    popupOnScreen = false;
    if (popup && !popup.isDestroyed()) popup.destroy();
    popup = null; popupReady = false;
  }
  if (BG_STYLES.includes(patch.background) || CLEAR_TONES.includes(patch.clearTone)) {
    if (BG_STYLES.includes(patch.background)) settings.background = patch.background;
    if (CLEAR_TONES.includes(patch.clearTone)) settings.clearTone = patch.clearTone;
    sendToKind(null, "glass:background", bgPayload());
  }
  if ("autostart" in patch) app.setLoginItemSettings({ openAtLogin: !!patch.autostart });
  if ("desktopLayer" in patch) {
    settings.desktopLayer = !!patch.desktopLayer;
    log("desktopLayer", settings.desktopLayer);
    // 換設定時重開小組件視窗，才能把「固定在桌面」的效果拿掉或加回來
    if (hostWin && !hostWin.isDestroyed()) hostWin.destroy();
    createHost();
  }
  saveSettings();
  return managerState();
});
ipcMain.on("mgr:reset-positions", () => {
  settings.positions = {};
  saveSettings();
  rebuildWidgets();
});
ipcMain.on("mgr:show-widgets", showAllWidgets);
// 只開放打開 Google 日曆設定頁
ipcMain.on("mgr:open-url", (_e, url) => {
  if (/^https:\/\/(calendar\.google\.com|opendata\.cwa\.gov\.tw|developer\.spotify\.com)\//.test(String(url))) shell.openExternal(url);
});
// 行程裡的連結、地址、視訊會議：只開 http(s) 網址，交給預設瀏覽器
ipcMain.on("cal:open-link", (_e, url) => {
  try { const u = new URL(String(url)); if (u.protocol === "https:" || u.protocol === "http:") shell.openExternal(u.href); } catch {}
});
ipcMain.on("mgr:open", (_e, section) => openManager(typeof section === "string" ? section : undefined));
function previewNotification(id) {
  const kind = id == null ? "ps5" : String(id).startsWith("demo:") ? id.slice(5) : "";
  const device = Object.hasOwn(NOTIFICATION_MODELS, kind)
    ? { id: "demo:" + kind, name: NOTIFICATION_MODELS[kind], battery: 85,
        ...(kind === "inzone" ? { left: 85, right: 85, box: 85 } : {}) }
    : devices.find(d => d.id === id);
  if (device) showPopup({ ...device, preview: true });
}
ipcMain.on("mgr:test-popup", (_e, id) => previewNotification(id));
ipcMain.on("mgr:open-folder", () => shell.openPath(app.getPath("userData")));
ipcMain.on("mgr:quit", () => app.quit());
// 管理程式改了 Pinterest 設定 → 通知 Pinterest 小組件重新讀
ipcMain.on("mgr:pins-changed", () => sendToKind("pinterest", "pins:changed"));

/* ───────── 自動更新（從 GitHub Releases 下載新版）───────── */
// 有新版時在背景下載，下載好之後：關掉程式時自動裝好；也可以在管理程式按「立即更新」。
// 畫面上的版本號：1.3.0 → 1.03（自動更新規定要 x.y.z，所以內部還是 1.3.0）；舊的 1.0.101 照原樣
const showVersion = (v) => { const m = /^1\.(\d+)\.0$/.exec(String(v || "")); return m && m[1] !== "0" ? `1.${m[1].padStart(2, "0")}` : String(v || ""); };
let update = { state: "idle", version: "", progress: 0, error: "" };
function setUpdate(patch) {
  update = { ...update, ...patch };
  managerWin?.webContents.send("update:state", update);
}
function setupUpdater() {
  if (!app.isPackaged) return; // 開發模式（npm start）不檢查
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("checking-for-update", () => setUpdate({ state: "checking", error: "" }));
  autoUpdater.on("update-available", (i) => setUpdate({ state: "downloading", version: showVersion(i.version), progress: 0 }));
  autoUpdater.on("update-not-available", () => setUpdate({ state: "latest" }));
  autoUpdater.on("download-progress", (p) => setUpdate({ state: "downloading", progress: Math.round(p.percent) }));
  autoUpdater.on("update-downloaded", (i) => {
    setUpdate({ state: "ready", version: showVersion(i.version) });
    tray?.setToolTip(`Glass Widgets（新版 ${i.version} 已下載，重新開啟後就會更新）`);
  });
  autoUpdater.on("error", (e) => setUpdate({ state: "error", error: String(e?.message || e).split("\n")[0].slice(0, 200) }));
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 30 * 1000);          // 開機 30 秒後檢查一次
  setInterval(check, 6 * 60 * 60 * 1000); // 之後每 6 小時
}
ipcMain.handle("update:get", () => ({ ...update, current: showVersion(app.getVersion()), packaged: app.isPackaged }));
ipcMain.on("update:check", () => app.isPackaged && autoUpdater.checkForUpdates().catch(() => {}));
ipcMain.on("update:install", () => { if (update.state === "ready") { app.isQuitting = true; autoUpdater.quitAndInstall(true, true); } });

/* ───────── 系統匣圖示 ───────── */
let tray = null;
function buildTrayMenu() {
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "開啟 Glass Widgets", click: () => openManager() },
    { label: "把小組件叫回來", click: showAllWidgets },
    { label: "重新整理小組件", click: reloadWidgets },
    { label: "顯示測試通知", click: () => previewNotification() },
    { type: "separator" },
    { label: "離開", click: () => app.quit() },
  ]));
}

/* ───────── Pinterest（讀公開的 RSS，不用登入也不用 API 金鑰）───────── */
// 把使用者貼的網址轉成 RSS 網址：
//   pinterest.com/帳號/        → pinterest.com/帳號/feed.rss（最新的 pin）
//   pinterest.com/帳號/圖版/   → pinterest.com/帳號/圖版.rss
const isPinterest = (host) => /(^|\.)pinterest\.(com|[a-z]{2}|com?\.[a-z]{2})$/i.test(host); // pinterest.com、.jp、.co.uk、.com.au
function pinterestFeedFrom(input) {
  let text = String(input || "").trim();
  if (!text) return null;
  if (!/^https?:\/\//i.test(text)) {
    if (/^[\w.-]+(\/[\w.%-]+)?\/?$/.test(text)) text = `https://www.pinterest.com/${text}`;
    else return null;
  }
  let url;
  try { url = new URL(text); } catch { return null; }
  if (!isPinterest(url.hostname)) return null;
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (parts.length === 0 || parts[0] === "pin") return null;
  const enc = parts.map(encodeURIComponent);
  if (parts[parts.length - 1].endsWith(".rss")) return `https://www.pinterest.com/${enc.join("/")}`;
  if (parts.length === 1) return `https://www.pinterest.com/${enc[0]}/feed.rss`;
  return `https://www.pinterest.com/${enc[0]}/${enc[1]}.rss`;
}

const decodeXML = (s = "") => s
  .replace(/^<!\[CDATA\[|\]\]>$/g, "")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&amp;/g, "&");

async function fetchPinsRss() {
  const feed = settings.pinterest.feed;
  if (!feed) return { needSetup: true };
  try {
    const res = await net.fetch(feed, { headers: { "User-Agent": "Mozilla/5.0 GlassWidgets" } });
    if (res.status === 404) return { error: "找不到這個帳號或圖版，網址對嗎？", feed };
    if (!res.ok) return { error: `Pinterest 回應錯誤（${res.status}）`, feed };
    const xml = await res.text();
    const title = decodeXML(xml.match(/<channel>\s*<title>([\s\S]*?)<\/title>/)?.[1]?.trim()) || "Pinterest";
    const pins = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => {
      const desc = decodeXML(item.match(/<description>([\s\S]*?)<\/description>/)?.[1]);
      const img = desc.match(/<img[^>]+src="([^"]+)"/)?.[1];
      return {
        img: img?.replace(/\/\d+x\//, "/474x/"), // RSS 給的是小圖，換成清楚一點的
        link: item.match(/<link>([\s\S]*?)<\/link>/)?.[1]?.trim(),
        title: decodeXML(item.match(/<title>([\s\S]*?)<\/title>/)?.[1]).trim().slice(0, 120),
      };
    }).filter((p) => p.img && /^https:\/\/i\.pinimg\.com\//.test(p.img));
    if (pins.length === 0) return { error: "這裡面還沒有 pin，或是不公開", feed, title };
    return { feed, title, pins };
  } catch {
    return { error: "連不到 Pinterest，等一下會再試", feed };
  }
}

const pinApi = createPinterestApi({ settings, save: saveSettings });

async function fetchPins() {
  const r = await fetchPinsRaw();
  log("pins", { count: r.pins?.length || 0, error: r.error || "", sample: r.pins?.[0]?.img || "" });
  return r;
}
async function fetchPinsRaw() {
  if (settings.pinterest.mode !== "api") return fetchPinsRss();
  try {
    return await pinApi.fetchPins();
  } catch (e) {
    return { error: e.message, loginExpired: !!e.loginExpired, accessDenied: !!e.accessDenied };
  }
}
// 舊版的「首頁推薦」拿掉了：把它留在電腦裡的網頁登入資料清掉（只做一次）
function cleanupPinterestHome() {
  if (!("pinterestHome" in settings)) return;
  delete settings.pinterestHome;
  saveSettings();
  session.fromPartition("persist:pinterest-web").clearStorageData().catch(() => {});
}

ipcMain.handle("pins:get", fetchPins);
ipcMain.handle("pins:status", () => ({
  loggedIn: pinApi.isLoggedIn(),
  username: settings.pinterest.username || "",
  clientId: settings.pinterest.clientId || "",
  source: settings.pinterest.source || null,
  redirectUri: pinApi.REDIRECT_URI,
  builtIn: !!(OAUTH.pinterest.appId && OAUTH.pinterest.appSecret), // 打包時就有 App 資料 → 只要按登入
}));
ipcMain.handle("pins:login", (_e, { clientId, clientSecret } = {}) =>
  pinApi.login(clientId || OAUTH.pinterest.appId, clientSecret || OAUTH.pinterest.appSecret));
ipcMain.handle("pins:boards", async () => {
  try { return { boards: await pinApi.listBoards() }; }
  catch (e) { return { error: e.message, loginExpired: !!e.loginExpired, accessDenied: !!e.accessDenied }; }
});
ipcMain.handle("pins:choose", (_e, source) => { pinApi.chooseSource(source); return fetchPins(); });
ipcMain.on("pins:logout", () => pinApi.logout());
ipcMain.handle("pins:set", async (_e, input) => {
  const feed = pinterestFeedFrom(input);
  if (!feed) return { needSetup: true, error: "請貼 Pinterest 的個人頁或圖版網址" };
  const prev = settings.pinterest.feed;
  settings.pinterest.feed = feed;
  const result = await fetchPinsRss();
  if (result.error) settings.pinterest.feed = prev; // 抓不到就不要存
  else { settings.pinterest.mode = "rss"; saveSettings(); }
  return result.error ? { ...result, needSetup: true } : result;
});
ipcMain.on("open-pin", (_e, link) => {
  // 只開 Pinterest 自己的網址
  try {
    const u = new URL(link);
    if (u.protocol === "https:" && isPinterest(u.hostname)) shell.openExternal(u.href);
  } catch {}
});

/* ───────── IPC ───────── */
// 中央氣象署：選了它而且有授權碼才用；回傳 null 代表用 Open-Meteo
const cwa = createCwa(settings, saveSettings, log);
// 捷徑：一收到就馬上更新電量小組件；接上充電器時也跳一下瀏海通知
const refreshPhones = () => { if (!firstSnapshot) evaluateDevices(); }; // 藍牙清單第一次到之前先不算（不然會亂跳連線通知）
const phonePush = createPhonePush(settings, saveSettings, {
  log,
  probe: probeLan,
  onPresence: refreshPhones,
  onConflict(content) {
    tray?.displayBalloon({ title: "捷徑電量回報衝突", content, iconType: "warning", noSound: true });
  },
  onReport(kind, st, chargerEvent) {
    refreshPhones();
    const { name, re } = PHONE_KINDS[kind];
    const dev = devices.find((d) => d.connected && re.test(d.name) && notificationKind(d) === kind);
    const id = dev?.id ?? `push-${kind}`;
    if (chargerEvent && st.charging && settings.bluetooth.notifyConnect && !isMuted(id)) {
      showPopup({ id, name, connected: true, ...dev, charging: true, battery: st.level ?? dev?.battery });
    } else if (dev && popupDevice?.id === dev.id && !popupDevice.preview && popupReady && popup && !popup.isDestroyed()) {
      popup.webContents.send("popup:device", popupPayload(dev));
    }
  },
});
const devicePics = createDevicePics(path.join(app.getPath("userData"), "device-pics"), PHONE_KINDS);
const phoneInfo = () => {
  const info = phonePush.info();
  for (const kind of Object.keys(info.devices)) info.devices[kind].pic = devicePics.get(kind);
  return info;
};
ipcMain.handle("phone:info", phoneInfo);
ipcMain.handle("phone:set", (_e, on) => { phonePush.setOn(on); return phoneInfo(); });
ipcMain.handle("phone:remove", (_e, kind, on) => { phonePush.setRemoved(kind, !!on); return phoneInfo(); });
ipcMain.handle("phone:unbind", (_e, kind) => { phonePush.unbind(kind); return phoneInfo(); });
ipcMain.handle("phone:new-token", () => { phonePush.newToken(); return phoneInfo(); });
// 選圖片：回傳 "ok"、"bad"（看不懂的檔案）或 ""（取消）
ipcMain.handle("phone:pic", async (_e, kind) => {
  if (!Object.hasOwn(PHONE_KINDS, kind)) return "";
  const r = await dialog.showOpenDialog(managerWin, { title: `選 ${PHONE_KINDS[kind].name} 的圖片`, properties: ["openFile"], filters: [{ name: "圖片", extensions: ["png", "jpg", "jpeg"] }] });
  if (r.canceled || !r.filePaths[0]) return "";
  try { return devicePics.set(kind, r.filePaths[0]) ? "ok" : "bad"; } catch (e) { log("device pic", e.message); return "bad"; }
});
ipcMain.handle("phone:pic-clear", (_e, kind) => devicePics.clear(kind));
// 公車到站：主程式抓（才能帶瀏覽器的 User-Agent，也不會被網頁的 CORS 擋）
const bus = createBus(net, log);
ipcMain.handle("bus:get", (_e, id) => bus.arrivals(typeof id === "string" ? id : ""));
ipcMain.handle("weather:cwa", async () => {
  if (settings.weatherSource !== "cwa" || !cwa.hasKey()) return null;
  return cwa.weather(settings.city);
});
ipcMain.handle("weather:cwa-test", async (_e, key) => {
  if (typeof key === "string" && key.trim()) cwa.setKey(key);
  const r = await cwa.weather(settings.city);
  return r.error ? { ok: false, error: r.error } : { ok: true, place: r.place, temp: r.current.temperature_2m, desc: r.current.desc };
});
ipcMain.handle("get-state", () => ({ devices, city: settings.city, batteryPrefs: settings.batteryWidget }));

/* ───────── 天氣自動定位 ───────── */
// 1. 先問 Windows 定位服務（準，但要使用者在 Windows 設定裡允許桌面程式取用位置）
// 2. 不行的話用網路 IP 估大概在哪個城市
// 地名用 BigDataCloud 的免費反查（不用金鑰），中文是「臺北市」這種正式名稱
function windowsLocation() {
  return new Promise((resolve) => {
    if (process.platform !== "win32") return resolve(null);
    const script = path.join(__dirname, "locate.ps1").replace("app.asar", "app.asar.unpacked");
    const p = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script], { windowsHide: true });
    let out = "";
    const timer = setTimeout(() => { p.kill(); resolve(null); }, 20000);
    p.stdout.setEncoding("utf8");
    p.stdout.on("data", (d) => (out += d));
    p.on("exit", () => {
      clearTimeout(timer);
      try {
        const r = JSON.parse(out.trim().split("\n").pop());
        resolve(r.ok && typeof r.lat === "number" ? r : null);
      } catch { resolve(null); }
    });
    p.on("error", () => { clearTimeout(timer); resolve(null); });
  });
}

let locating = null;
let locateInfo = { source: "", at: 0, error: "" };
async function locateCity() {
  if (locating) return locating;
  locating = (async () => {
    const pos = await windowsLocation();
    const url = new URL("https://api.bigdatacloud.net/data/reverse-geocode-client");
    url.searchParams.set("localityLanguage", "zh-Hant");
    if (pos) { url.searchParams.set("latitude", pos.lat); url.searchParams.set("longitude", pos.lon); }
    const d = await (await net.fetch(url.href)).json();
    const lat = pos?.lat ?? d.latitude, lon = pos?.lon ?? d.longitude;
    if (typeof lat !== "number" || typeof lon !== "number") throw new Error("定位失敗");
    const name = d.city || d.principalSubdivision || d.locality || "目前位置";
    const moved = Math.abs(lat - settings.city.lat) > 0.03 || Math.abs(lon - settings.city.lon) > 0.03 || name !== settings.city.name;
    settings.city = { name, lat: Math.round(lat * 1e4) / 1e4, lon: Math.round(lon * 1e4) / 1e4 };
    saveSettings();
    locateInfo = { source: pos ? "windows" : "ip", at: Date.now(), error: "" };
    if (moved) reloadKind("weather");
    managerWin?.webContents.send("mgr:refresh");
    return { ok: true, city: settings.city, source: locateInfo.source };
  })().catch((e) => {
    locateInfo = { ...locateInfo, error: e.message || "定位失敗" };
    return { error: locateInfo.error };
  }).finally(() => { locating = null; });
  return locating;
}
ipcMain.handle("weather:locate", () => locateCity());
function startAutoLocate() {
  const run = () => settings.weatherAuto && locateCity();
  setTimeout(run, 8000);                 // 開機後定位一次
  setInterval(run, 3 * 60 * 60 * 1000);  // 之後每 3 小時（帶筆電出門會跟著換）
}

/* ───────── Google 日曆 ───────── */
const google = createGoogle({ settings, save: saveSettings, config: OAUTH.google });

/* ───────── Spotify 帳號：沒在播放時顯示最近常聽的 ───────── */
const spotify = createSpotify({ settings, save: saveSettings, builtInClientId: OAUTH.spotify.clientId, log });
const pushSpotifyFav = async (force) => broadcast("spotify:fav", await spotify.favorites(force));
ipcMain.handle("spotify:status", () => spotify.status());
ipcMain.handle("spotify:clientId", (_e, id) => { spotify.setClientId(id); return spotify.status(); });
ipcMain.handle("spotify:login", async () => {
  const r = await spotify.login();
  if (r.ok) { pushSpotifyFav(true); spPoll(300); }
  return r;
});
ipcMain.handle("spotify:logout", () => { spotify.logout(); pushSpotifyFav(); spPoll(0); return spotify.status(); });
ipcMain.handle("spotify:fav", (_e, force) => spotify.favorites(!!force));
const calendar = createCalendar({
  google,
  onUpdate: (data) => {
    sendToKind("calendar", "cal:update", data);
    managerWin?.webContents.send("mgr:refresh");
  },
});
ipcMain.handle("cal:get", () => calendar.get());
ipcMain.handle("cal:refresh", () => calendar.refresh());
// 從日曆小組件新增行程
ipcMain.handle("cal:writable", async () => {
  if (!google.isLoggedIn()) return { loggedIn: false };
  if (!google.canWrite()) return { loggedIn: true, canWrite: false };
  try { return { loggedIn: true, canWrite: true, calendars: (await google.listCalendars()).filter((c) => c.canWrite) }; }
  catch (e) { return { loggedIn: true, canWrite: true, error: e.message }; }
});
ipcMain.handle("cal:add", async (_e, ev) => {
  if (!google.canWrite()) return { error: "要先重新登入 Google，允許「新增行程」" };
  try {
    const r = await google.createEvent(ev || {});
    log("calendar event added");
    calendar.refresh().catch(() => {});
    return { ok: true, ...r };
  } catch (e) { return { error: e.message }; }
});
// 地點建議：Photon（OpenStreetMap 的資料，專門給「邊打字邊找」用的免費服務），以天氣設定的城市為中心優先
const placeCache = new Map();
ipcMain.handle("place:search", async (_e, q) => {
  q = String(q || "").trim().slice(0, 100);
  if (q.length < 1) return [];
  if (placeCache.has(q)) return placeCache.get(q);
  try {
    const u = new URL("https://photon.komoot.io/api/");
    u.searchParams.set("q", q);
    u.searchParams.set("limit", "6");
    if (settings.city?.lat != null) { u.searchParams.set("lat", settings.city.lat); u.searchParams.set("lon", settings.city.lon); }
    const res = await net.fetch(u.href, { headers: { "User-Agent": "GlassWidgets/1.0 (desktop widget)" } });
    if (!res.ok) return [];
    const data = await res.json();
    const out = [];
    for (const f of data.features || []) {
      const p = f.properties || {};
      const street = [p.street, p.housenumber ? p.housenumber + "號" : ""].join("");
      // 台灣的地址習慣：城市→區→路→號
      const addr = [p.city || p.county || p.state, p.district, street].filter(Boolean).join("");
      const name = p.name || street || addr;
      if (!name) continue;
      const full = name && addr && !addr.includes(name) ? `${name}，${addr}` : addr || name;
      if (out.some((o) => o.full === full)) continue;
      out.push({ name, addr: addr && addr !== name ? addr : "", full });
    }
    placeCache.set(q, out);
    if (placeCache.size > 200) placeCache.delete(placeCache.keys().next().value);
    return out;
  } catch { return []; }
});
// 重新登入（為了多拿「新增行程」的權限）
ipcMain.handle("cal:relogin", async () => {
  const r = await google.login();
  if (r.ok) calendar.refresh().catch(() => {});
  return r;
});
// 日曆的新增面板要打字：讓小組件視窗拿到鍵盤
ipcMain.on("host:focus", () => { if (hostWin && !hostWin.isDestroyed()) { hostWin.setIgnoreMouseEvents(false); hostWin.focus(); } });
ipcMain.handle("google:status", () => ({ configured: google.configured(), loggedIn: google.isLoggedIn(), email: google.email() }));
ipcMain.handle("google:login", async () => {
  const r = await google.login();
  if (r.ok) calendar.refresh().catch(() => {});
  return r;
});
ipcMain.handle("google:logout", async () => { await google.logout(); return calendar.refresh(); });
ipcMain.handle("google:calendars", async () => {
  try { return { calendars: await google.listCalendars() }; }
  catch (e) { return { error: e.message, loginExpired: !!e.loginExpired }; }
});
ipcMain.handle("google:choose", (_e, id, on) => { google.chooseCalendar(String(id), !!on); return calendar.refresh(); });
ipcMain.on("popup:close", () => { clearTimeout(popupTimer); popupDevice = behindShot = popupCapturing = null; popupOnScreen = false; popup?.setIgnoreMouseEvents(true, { forward: true }); schedulePopupKill(); }); // 瀏海收回去了

/* ───────── 智慧家庭：Philips Hue（本機 Bridge） ───────── */
const hue = createHue(settings, saveSettings, log);
// Matter（Tapo 冷氣、電扇…）：配對過才啟動（matter.js 很大，沒用到就不要載）
let matter = null;
// 設備狀態變了（Matter 訂閱、Hue 事件）→ 請家庭小組件馬上重讀
let homeChangedTimer = null;
function homeChanged(report) {
  if (report?.id && Number.isInteger(report.mode)) {
    sendToKind("home", "home:changed", report);
    return;
  }
  homeChangedTimer ??= setTimeout(() => {
    homeChangedTimer = null;
    sendToKind("home", "home:changed");
  }, 200);
}
const matterHome = () => (matter ||= createMatterHome({ storageDir: path.join(app.getPath("userData"), "matter"), log, onChange: homeChanged }));
const matterOn = () => !!settings.matter?.paired;
async function matterItems() {
  if (!matterOn()) return [];
  try { return await matterHome().state(); } catch (e) { log("matter state failed", e.message); return []; }
}
ipcMain.handle("home:get", async (_e, force) => {
  const [h, m] = await Promise.all([hue.state(force !== false), matterItems()]);
  const prefs = hue.info();
  if (!m.length) return { ...h, prefs };
  // 有 Matter 設備：Hue 沒設定也照樣顯示 Matter 的方塊
  return { items: [...m, ...(h.items || [])], prefs, hueError: h.items ? undefined : h.error };
});
ipcMain.handle("home:set", async (_e, id, on) => {
  const r = String(id).startsWith("m") ? await matterHome().set(String(id), { on: !!on }) : await hue.set(String(id), !!on);
  sendToKind("home", "home:changed");
  return r;
});
// 調整：燈＝{ bri }、冷氣＝{ setpoint }、電扇＝{ pct }
ipcMain.handle("home:adjust", async (_e, id, v = {}) => {
  id = String(id);
  if (id.startsWith("m")) return matterHome().set(id, {
    ...(typeof v.setpoint === "number" ? { setpoint: v.setpoint } : {}),
    ...(typeof v.pct === "number" ? { pct: v.pct } : {}),
    ...([1, 3, 4, 7, 8].includes(v.mode) ? { mode: v.mode } : {}),
  });
  if (v.color) return hue.setColor(id, v.color);
  return hue.setBri(id, Number(v.bri));
});
ipcMain.handle("matter:info", () => ({ paired: matterOn() }));
ipcMain.handle("matter:pair", async (_e, code) => {
  const r = await matterHome().pair(String(code || ""));
  if (r.ok) { settings.matter = { paired: true }; saveSettings(); sendToKind("home", "home:changed"); }
  return r;
});
ipcMain.handle("matter:unpair", async () => {
  if (matterOn()) await matterHome().unpairAll().catch(() => {});
  settings.matter = { paired: false };
  saveSettings();
  sendToKind("home", "home:changed");
  return { ok: true };
});
ipcMain.handle("hue:info", () => hue.info());
ipcMain.handle("hue:discover", () => hue.discover());
ipcMain.handle("hue:pair", async (_e, ip) => {
  const r = await hue.pair(String(ip || "").trim());
  if (r.ok) { sendToKind("home", "home:changed"); hue.watch(homeChanged); }
  return r;
});
ipcMain.handle("hue:unpair", () => { hue.stopWatch(); hue.unpair(); sendToKind("home", "home:changed"); return hue.info(); });
ipcMain.handle("hue:prefs", (_e, prefs) => { hue.setPrefs(prefs || {}); sendToKind("home", "home:changed"); return hue.info(); });

/* ───────── 啟動 ───────── */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // 再點一次程式捷徑 → 打開管理程式
  app.on("second-instance", () => openManager());
  app.whenReady().then(() => {
    // 記憶體：開了 20 秒、之後每 30 分鐘把每個程序用多少寫進 debug.log（之後要查誰吃記憶體比較好查）
    const memLog = () => {
      const { webContents } = require("electron");
      const pages = new Map(webContents.getAllWebContents().map((w) => [w.getOSProcessId(), path.basename(String(w.getURL()).split("?")[0]) || "page"]));
      const mb = (kb) => Math.round((kb || 0) / 1024);
      // mb：當下佔用的實體記憶體；priv：真正屬於這個程序的記憶體（只有 Windows 有，比較優化前後要看這個）
      const procs = app.getAppMetrics().map((m) => ({ type: m.type === "Tab" ? pages.get(m.pid) || "Tab" : m.type === "Utility" ? m.serviceName || m.name || "Utility" : m.type, mb: mb(m.memory?.workingSetSize), priv: mb(m.memory?.privateBytes) }));
      if (helper && helperMem) procs.push({ type: "helper", ...helperMem }); // 小幫手不是 Electron 的程序，用它心跳裡回報的
      const sum = (k) => procs.reduce((a, p) => a + p[k], 0);
      log("memory", { totalMB: sum("mb"), privateMB: sum("priv"), procs });
    };
    setTimeout(memLog, 20000);
    setInterval(memLog, 30 * 60000);
    nativeTheme.themeSource = "dark"; // 讓毛玻璃是深色，白字才看得清楚
    readSysLight();
    nativeTheme.on("updated", readSysLight); // Windows 換深淺色時通常會觸發
    setInterval(readSysLight, 60000);        // 保險：沒觸發的話一分鐘內也會跟上
    app.setAppUserModelId("local.glasswidgets.app");
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, "assets", "tray.png")));
    tray.setToolTip("Glass Widgets");
    tray.on("click", () => openManager());
    tray.on("balloon-click", () => openManager("bluetooth"));
    buildTrayMenu();
    lockPermissions();
    startHelper();
    syncPods();
    cleanupPinterestHome();
    phonePush.apply();
    createHost();
    refreshWallpaper(true);
    setInterval(refreshWallpaper, 30 * 1000); // 換桌布時跟著換（只看檔案時間，很省）
    for (const ev of ["display-metrics-changed", "display-added", "display-removed"]) screen.on(ev, fitHostToScreen);
    calendar.start();
    setupUpdater();
    startAutoLocate();
    hue.watch(homeChanged);                 // Hue 即時同步
    if (matterOn()) setTimeout(matterItems, 3000); // Matter：先連上、開始訂閱（手機改了也會馬上知道）
    // 鎖定螢幕、睡眠時小組件停止更新，省電
    powerMonitor.on("lock-screen", () => setPaused(true));
    powerMonitor.on("suspend", () => setPaused(true));
    powerMonitor.on("unlock-screen", () => setPaused(false));
    powerMonitor.on("resume", () => setPaused(false));
    if (FIRST_RUN) { saveSettings(); openManager(); } // 第一次打開時順便打開管理程式
  });
  app.on("before-quit", () => {
    app.isQuitting = true;
    matter?.close();
    helper?.kill();
  });
  app.on("window-all-closed", () => {}); // 關掉所有小組件也不要結束，留在系統匣
}
