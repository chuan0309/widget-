const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

// 把 data-icon="xxx" 換成真的圖示
function fillIcons(root = document) {
  root.querySelectorAll("[data-icon]").forEach((el) => {
    el.innerHTML = icon(el.dataset.icon);
    el.removeAttribute("data-icon");
  });
}
fillIcons();

let state = null;
const escapeHTML = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

let toastTimer;
function toast(text) {
  $("toast").textContent = text;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 2200);
}

async function save(patch, message) {
  state = await window.api.mgrSet(patch);
  render();
  if (message) toast(message);
}

/* ───────── 左邊選單切換 ───────── */
// 有些頁面把好幾段放在一起；從小組件按「去設定」進來時會捲到那一段
const PAGES = { accounts: ["calendar", "spotify", "pinterest"], world: ["weather", "clock"] };
const LOADERS = { pinterest: () => loadPinterest(), calendar: () => loadGoogle(), spotify: () => loadSpotify(), home: () => loadHue() };
function go(target) {
  const page = PAGES[target] ? target : Object.keys(PAGES).find((k) => PAGES[k].includes(target)) || target;
  const known = PAGES[page] || document.querySelector(`section[data-section="${page}"]`);
  if (!known) return go("widgets");
  const shown = PAGES[page] || [page];
  document.querySelectorAll("nav button").forEach((b) => {
    b.classList.toggle("on", b.dataset.go === page);
    if (b.dataset.go === page) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
  document.querySelectorAll("section").forEach((s) => s.classList.toggle("on", shown.includes(s.dataset.section)));
  $("main").classList.toggle("multi", shown.length > 1);
  $("pageTitle").textContent = $("barTitle").textContent = document.querySelector(`nav button[data-go="${page}"]`).textContent;
  $("main").scrollTop = 0;
  const loading = shown.map((k) => LOADERS[k]?.());
  // 上面幾段讀完才知道高度，讀完再捲過去
  if (target !== page && shown.indexOf(target) > 0) Promise.allSettled(loading).then(() => document.querySelector(`section.on[data-section="${target}"]`)?.scrollIntoView());
}
$("main").addEventListener("scroll", () => $("main").classList.toggle("scrolled", $("main").scrollTop > 40), { passive: true });
document.querySelectorAll("nav button").forEach((b) => b.addEventListener("click", () => go(b.dataset.go)));
window.api.onGoto((section) => go(section));

/* ───────── 小組件 ───────── */
const WIDGET_INFO = [
  { kind: "clock", name: "時鐘", icon: "schedule" },
  { kind: "weather", name: "天氣", icon: "partly_cloudy" },
  { kind: "aqi", name: "空氣品質", icon: "foggy" },
  { kind: "battery", name: "電量", icon: "buds" },
  { kind: "calendar", name: "Google 日曆", icon: "calendar" },
  { kind: "pinterest", name: "Pinterest", icon: "pin" },
  { kind: "home", name: "家庭", icon: "home" },
  { kind: "music", name: "音樂", icon: "music" },
  { kind: "bus", name: "公車", icon: "bus" },
];
const SIZE_NAMES = { s: "小", m: "中", l: "大" };
// 疊放自動輪播的間隔（跟主程式的 ROTATE_SECS 一樣）
const ROTATE_CHOICES = [[60, "每 1 分鐘"], [120, "每 2 分鐘"], [300, "每 5 分鐘"], [600, "每 10 分鐘"], [900, "每 15 分鐘"], [1800, "每 30 分鐘"], [3600, "每 1 小時"]];

function renderWidgets() {
  renderStacks();
  $("widgetGrid").replaceChildren(...WIDGET_INFO.map((w) => {
    const on = !!state.settings.widgets[w.kind];
    const cur = state.settings.sizes?.[w.kind] || "s";
    const card = document.createElement("div");
    card.className = "w-card" + (on ? " on" : "");
    card.innerHTML = `
      <span class="w-preview">${icon(w.icon)}</span>
      <label class="w-foot">
        <span class="row-text"><b>${w.name}</b></span>
        <input type="checkbox" class="switch" ${on ? "checked" : ""} />
      </label>
      <span class="seg">${["s", "m", "l"].map((z) => `<button data-size="${z}" class="${z === cur ? "on" : ""}">${SIZE_NAMES[z]}</button>`).join("")}</span>`;
    card.querySelector("input").addEventListener("change", (e) =>
      save({ widgets: { [w.kind]: e.target.checked } }, e.target.checked ? `已加入${w.name}` : `已移除${w.name}`));
    card.querySelectorAll(".seg button").forEach((b) => b.addEventListener("click", () =>
      save({ sizes: { [w.kind]: b.dataset.size } }, `${w.name}改成${SIZE_NAMES[b.dataset.size]}尺寸`)));
    return card;
  }));
}
/* 疊放 */
function saveStacks(stacks, msg) { return save({ stacks }, msg); }
function renderStacks() {
  const stacks = (state.settings.stacks || []).map((st) => ({ ...st, items: [...st.items] }));
  const box = $("stackList");
  if (stacks.length === 0) {
    box.replaceChildren();
    return;
  }
  box.replaceChildren(...stacks.map((st, si) => {
    const el = document.createElement("div");
    el.className = "group stack-card";
    const info = (k) => WIDGET_INFO.find((w) => w.kind === k);
    const missing = WIDGET_INFO.filter((w) => !st.items.includes(w.kind));
    el.innerHTML = `
      <div class="stack-top">
        <b>疊放 ${si + 1}</b>
        <span class="seg">${["s", "m", "l"].map((z) => `<button data-size="${z}" class="${z === st.size ? "on" : ""}">${SIZE_NAMES[z]}</button>`).join("")}</span>
        <button class="btn small ghost" data-del>移除</button>
      </div>
      <div class="stack-items">${st.items.map((k, i) => `
        <div class="stack-item">
          <span class="row-icon">${icon(info(k).icon)}</span><span class="name">${info(k).name}</span>
          <span class="move"><button data-up="${i}" ${i === 0 ? "disabled" : ""}>↑</button><button data-down="${i}" ${i === st.items.length - 1 ? "disabled" : ""}>↓</button><button data-rm="${i}" title="從疊放拿掉" aria-label="拿掉${info(k).name}">✕</button></span>
        </div>`).join("")}</div>
      <div class="stack-bottom">
        ${missing.length ? `<select data-add><option value="">＋ 加入小組件…</option>${missing.map((w) => `<option value="${w.kind}">${w.name}</option>`).join("")}</select>` : ""}
        <label>自動輪播<select data-every class="select small" ${st.rotate ? "" : "disabled"}>${ROTATE_CHOICES.map(([v, n]) => `<option value="${v}" ${(st.rotateSec || 60) === v ? "selected" : ""}>${n}</option>`).join("")}</select>
          <input type="checkbox" class="switch" data-rotate ${st.rotate ? "checked" : ""} /></label>
      </div>`;
    const commit = (msg) => saveStacks(stacks, msg);
    el.querySelectorAll("[data-size]").forEach((b) => b.addEventListener("click", () => { st.size = b.dataset.size; commit(`疊放改成${SIZE_NAMES[st.size]}尺寸`); }));
    el.querySelector("[data-del]").addEventListener("click", () => { stacks.splice(si, 1); commit("已移除疊放"); });
    el.querySelectorAll("[data-up]").forEach((b) => b.addEventListener("click", () => { const i = +b.dataset.up; [st.items[i - 1], st.items[i]] = [st.items[i], st.items[i - 1]]; commit(); }));
    el.querySelectorAll("[data-down]").forEach((b) => b.addEventListener("click", () => { const i = +b.dataset.down; [st.items[i + 1], st.items[i]] = [st.items[i], st.items[i + 1]]; commit(); }));
    el.querySelectorAll("[data-rm]").forEach((b) => b.addEventListener("click", () => {
      st.items.splice(+b.dataset.rm, 1);
      if (st.items.length === 0) stacks.splice(si, 1);
      commit("已拿掉");
    }));
    el.querySelector("[data-add]")?.addEventListener("change", (e) => { if (e.target.value) { st.items.push(e.target.value); commit("已加入疊放"); } });
    const everyName = () => ROTATE_CHOICES.find(([v]) => v === (st.rotateSec || 60))[1];
    el.querySelector("[data-rotate]").addEventListener("change", (e) => { st.rotate = e.target.checked; commit(e.target.checked ? `${everyName()}自動換下一個` : "不自動輪播"); });
    el.querySelector("[data-every]").addEventListener("change", (e) => { st.rotateSec = Number(e.target.value); commit(`改成${everyName()}換一個`); });
    return el;
  }));
}
$("addStack").addEventListener("click", () => {
  const stacks = [...(state.settings.stacks || []), { id: Date.now().toString(36), items: ["clock", "weather", "calendar"], size: "s", rotate: false }];
  saveStacks(stacks, "已新增疊放（時鐘、天氣、日曆），可以再改");
});

$("showWidgets").addEventListener("click", () => { window.api.mgrShowWidgets(); toast("小組件回來了"); });
$("resetPos").addEventListener("click", () => { window.api.mgrResetPositions(); toast("已放回右上角"); });

/* ───────── 外觀 ───────── */
function renderLook() {
  $("tint").value = state.settings.tint ?? 30;
  showTint($("tint").value);
  const bg = state.settings.background || "glass";
  document.querySelectorAll(".bg-card[data-bg]").forEach((c) => {
    const selected = c.dataset.bg === bg;
    c.classList.toggle("on", selected);
    c.setAttribute("aria-pressed", String(selected));
  });
  const clear = bg === "clear";
  const tone = state.settings.clearTone || "auto";
  $("clearOptions").hidden = !clear;
  $("tintPreview").classList.toggle("clear-mode", clear);
  $("tintPreview").classList.toggle("sys-light", tone === "light" || (tone === "auto" && state.sysLight));
  document.querySelectorAll("#clearOptions [data-tone]").forEach((button) => {
    const selected = tone === button.dataset.tone;
    button.classList.toggle("on", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  $("tintBlock").hidden = !["glass", "clear"].includes(bg); // 透明程度只有玻璃背景才有用
  $("boldText").checked = state.settings.boldText === true;
  showFont(fwOf(state.settings.fontWeight));
}
const fwOf = (v) => (v === "light" ? 400 : v === "bold" || v == null ? 600 : Number(v) || 600);
const FW_NAMES = { 300: "很細", 350: "細", 400: "細", 450: "標準", 500: "標準", 550: "中粗", 600: "粗", 650: "粗", 700: "很粗", 750: "很粗", 800: "最粗" };
function showFont(w) {
  $("fw").value = w;
  $("fwSample").style.setProperty("--fw", w);
  const bold = $("boldText").checked;
  $("fwSample").classList.toggle("bold-text", bold);
  $("fwOut").textContent = bold ? `基礎字重 ${w}` : `${FW_NAMES[w] || ""} ${w}`;
}
$("boldText").addEventListener("change", (e) => {
  const boldText = e.target.checked;
  state.settings.boldText = boldText;
  showFont(Number($("fw").value));
  save({ boldText }, "已套用");
});
// 拖的時候小組件就跟著變（間隔一下，不要每一格都存檔）
let fwTimer = null;
$("fw").addEventListener("input", (e) => {
  const w = Number(e.target.value);
  showFont(w);
  state.settings.fontWeight = w;
  clearTimeout(fwTimer);
  fwTimer = setTimeout(() => window.api.mgrSet({ fontWeight: w }), 60);
});
$("fw").addEventListener("change", (e) => {
  clearTimeout(fwTimer);
  save({ fontWeight: Number(e.target.value) }, "已儲存");
});
document.querySelectorAll(".bg-card[data-bg]").forEach((c) => c.addEventListener("click", () => {
  state.settings.background = c.dataset.bg;
  renderLook();
  save({ background: c.dataset.bg }, "已套用");
}));
document.querySelectorAll("#clearOptions [data-tone]").forEach((button) => button.addEventListener("click", () => {
  state.settings.clearTone = button.dataset.tone;
  renderLook();
  save({ clearTone: button.dataset.tone }, "已套用");
}));
// 透明程度滑桿：拖的時候即時預覽（不存檔），放開時才存
function showTint(v) { $("tintPreview").style.setProperty("--t", String(v / 100)); }
$("tint").addEventListener("input", (e) => { showTint(e.target.value); window.api.previewTint(Number(e.target.value)); });
$("tint").addEventListener("change", (e) => save({ tint: Number(e.target.value) }));

/* ───────── 藍牙 ───────── */
function renderBluetooth() {
  const bt = state.settings.bluetooth;
  $("btConnect").checked = bt.notifyConnect;
  $("btLow").checked = bt.notifyLow;
  $("btThresholdRow").hidden = !bt.notifyLow;
  $("btThreshold").value = bt.lowThreshold;
  $("btThresholdOut").textContent = `${bt.lowThreshold}%`;
  const shape = state.settings.popupShape === "notch" ? "notch" : "card";
  document.querySelectorAll("#popupShape [data-shape]").forEach((b) => b.classList.toggle("on", b.dataset.shape === shape));
  const ps = shape === "card" ? state.settings.cardStyle || "light" : state.settings.popupStyle || (["glass", "clear"].includes(state.settings.background) ? "glass" : state.settings.background === "light" ? "light" : "dark"); // 沒選過＝跟著小組件
  document.querySelectorAll("#popupStyle [data-ps]").forEach((b) => b.classList.toggle("on", b.dataset.ps === ps));
  renderDevices();
}

// 我的裝置：一張表管通知、電量小組件，也可以整台移除（移除後都不出現，可以加回來）
function renderDevices() {
  const prefs = state.settings.batteryWidget || {};
  const { muted = {}, artwork = {} } = state.settings.bluetooth;
  const removed = prefs.removed || {};
  $("battSmall").value = prefs.small || "ios";
  $("battPods").checked = prefs.nearbyPods === true;
  $("removedBox").hidden = !Object.keys(removed).length;
  $("removedList").replaceChildren(...Object.entries(removed).map(([id, name]) => {
    const row = document.createElement("div");
    row.className = "row";
    row.innerHTML = `<span class="row-text"><b>${escapeHTML(name)}</b></span><button class="btn small ghost">加回來</button>`;
    row.querySelector("button").addEventListener("click", () => save({ batteryWidget: { remove: { [id]: "" } } }, `已加回「${name}」`));
    return row;
  }));

  // 跟小組件同一個順序：最近連上或使用的在最前面
  const list = state.devices.filter((d) => !removed[d.id])
    .sort((a, b) => Number(b.connected) - Number(a.connected) || (b.since || 0) - (a.since || 0) || a.name.localeCompare(b.name));
  if (list.length === 0) {
    $("deviceList").innerHTML = `<div class="row"><span class="row-text"><small>還沒有偵測到裝置</small></span></div>`;
    return;
  }
  const counts = new Map();
  for (const d of list) counts.set(d.name, (counts.get(d.name) || 0) + 1);
  const head = document.createElement("div");
  head.className = "dev-head";
  head.innerHTML = "<span>通知</span><span>電量</span><i></i>";
  $("deviceList").replaceChildren(head, ...list.map((d) => {
    const row = document.createElement("div");
    row.className = "row";
    const kind = notificationKind(d), type = deviceType(d.name, d.cod);
    const label = d.name + (counts.get(d.name) > 1 ? ` ${String(d.id).slice(-4)}` : ""); // 同名的手把用末四碼分辨
    const pct = (v) => (v == null ? "—" : v + "%");
    const status = !d.connected ? "未連線"
      : d.id === "USB-INZONEBUDS" ? `左 ${pct(d.left)}・右 ${pct(d.right)}`
      : d.battery != null ? `${d.battery}%` : "已連線";
    row.innerHTML = `${kind ? `<img class="product" alt="" />` : `<span class="product plain">${deviceIcon(type)}</span>`}
      <span class="row-text"><b>${escapeHTML(label)}</b><small>${status}</small></span>
      <span class="dev-cell">${kind ? `<input type="checkbox" class="switch" data-notify ${muted[d.id] ? "" : "checked"} />` : ""}</span>
      <span class="dev-cell"><input type="checkbox" class="switch" data-batt ${prefs.hidden?.[d.id] ? "" : "checked"} /></span>
      <button class="dev-x" title="移除" aria-label="移除 ${escapeHTML(label)}"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15"/></svg></button>`;
    // 每張 SVG 自成文件，同頁顯示兩支手把時不會共用漸層。
    if (kind) row.querySelector(".product").src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(deviceArtFor(notificationName(d), type, artwork[d.id]));
    if (kind === "ps5") {
      const select = document.createElement("select");
      select.className = "select";
      select.setAttribute("aria-label", "手把顏色 " + label);
      for (const [value, name] of [["dualsense", "白色"], ["dualsenseBlack", "黑色"]]) select.add(new Option(name, value));
      select.value = artwork[d.id] || "dualsense";
      select.onchange = async () => {
        await save({ bluetooth: { artwork: { [d.id]: select.value } } }, "已換顏色");
        window.api.mgrTestPopup(d.id); // 跳一次讓你看
      };
      row.querySelector(".row-text").after(select);
    }
    const notify = row.querySelector("[data-notify]"), batt = row.querySelector("[data-batt]");
    notify?.setAttribute("aria-label", "通知 " + label);
    batt.setAttribute("aria-label", "顯示在電量小組件 " + label);
    notify?.addEventListener("change", (e) => save({ bluetooth: { mute: { [d.id]: !e.target.checked } } }, e.target.checked ? "會通知" : "不再通知"));
    batt.addEventListener("change", (e) => save({ batteryWidget: { hide: { [d.id]: !e.target.checked } } }, e.target.checked ? "會顯示電量" : "不顯示電量"));
    row.querySelector(".dev-x").addEventListener("click", () => save({ batteryWidget: { remove: { [d.id]: label } } }, `已移除「${label}」，下面可以加回來`));
    return row;
  }));
}

/* ───────── 清單拖曳排序：按住一列（或左邊的 ⋮⋮）上下拖，放開就存 ───────── */
// rows 要有 data-id；按鈕、開關、選單上按下去不會開始拖
function makeSortable(box, onDrop) {
  let drag = null;
  box.addEventListener("pointerdown", (e) => {
    const row = e.target.closest("[data-id]");
    if (!row || e.button !== 0 || e.target.closest("button:not(.drag), input, select, label")) return;
    drag = { row, y: e.clientY, id: e.pointerId, on: false };
  });
  box.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (!drag.on) {
      if (Math.abs(e.clientY - drag.y) < 5) return;
      drag.on = true;
      box.setPointerCapture(drag.id);
      drag.row.classList.add("dragging");
      document.body.classList.add("sorting");
    }
    const over = [...box.querySelectorAll("[data-id]")].find((r) => { const b = r.getBoundingClientRect(); return e.clientY >= b.top && e.clientY < b.bottom; });
    if (!over || over === drag.row) return;
    const b = over.getBoundingClientRect();
    box.insertBefore(drag.row, e.clientY > b.top + b.height / 2 ? over.nextSibling : over);
  });
  const end = () => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (!d.on) return;
    d.row.classList.remove("dragging");
    document.body.classList.remove("sorting");
    onDrop([...box.querySelectorAll("[data-id]")].map((r) => r.dataset.id));
  };
  box.addEventListener("pointerup", end);
  box.addEventListener("pointercancel", end);
}

$("battSmall").addEventListener("change", (e) => {
  state.settings.batteryWidget = { ...(state.settings.batteryWidget || {}), small: e.target.value };
  save({ batteryWidget: { small: e.target.value } }, "已套用");
});
$("battPods").addEventListener("change", (e) => {
  state.settings.batteryWidget = { ...(state.settings.batteryWidget || {}), nearbyPods: e.target.checked };
  save({ batteryWidget: { nearbyPods: e.target.checked } }, e.target.checked ? "會顯示附近的 AirPods" : "不顯示附近的 AirPods");
});
$("btConnect").addEventListener("change", (e) => save({ bluetooth: { notifyConnect: e.target.checked } }));
$("btLow").addEventListener("change", (e) => save({ bluetooth: { notifyLow: e.target.checked } }));
$("btThreshold").addEventListener("input", (e) => ($("btThresholdOut").textContent = `${e.target.value}%`));
$("btThreshold").addEventListener("change", (e) => save({ bluetooth: { lowThreshold: Number(e.target.value) } }, "已儲存"));
for (const [kind, name] of Object.entries(NOTIFICATION_MODELS)) {
  $("btDemo").add(new Option(kind === "ps5" ? "PS5 DualSense" : name, "demo:" + kind));
}
$("btTest").addEventListener("click", () => window.api.mgrTestPopup($("btDemo").value));
// 換樣式：存起來，順便跳一次測試通知讓你直接看到
document.querySelectorAll("#popupStyle [data-ps]").forEach((b) => b.addEventListener("click", async () => {
  const key = state.settings.popupShape === "notch" ? "popupStyle" : "cardStyle"; // 兩種外型的顏色分開記
  await save({ [key]: b.dataset.ps }, `通知改成「${b.textContent}」`);
  window.api.mgrTestPopup($("btDemo").value);
}));
document.querySelectorAll("#popupShape [data-shape]").forEach((b) => b.addEventListener("click", async () => {
  await save({ popupShape: b.dataset.shape }, `通知改成「${b.textContent}」`);
  renderBluetooth();
  window.api.mgrTestPopup($("btDemo").value);
}));
window.api.onDevices((list) => { if (state) { state.devices = list; renderDevices(); } });

/* ───────── Pinterest ───────── */
async function loadPinterest() {
  const st = await window.api.pinterestStatus();
  $("pnRedirect").textContent = st.redirectUri;
  if (st.clientId && !$("pnAppId").value) $("pnAppId").value = st.clientId;
  const pins = await window.api.getPins();

  let html;
  if (st.loggedIn) {
    html = `<div class="row">
        <span class="row-icon">${icon("check_circle")}</span>
        <span class="row-text"><b>已登入 ${st.username ? "@" + escapeHTML(st.username) : "Pinterest"}</b>
          <small>${st.source ? "顯示中：" + escapeHTML(st.source.name) : "還沒選圖版"}</small></span>
        <button class="btn small ghost" id="pnLogout">${icon("logout")}登出</button>
      </div>`;
  } else if (pins.pins || pins.title) {
    html = `<div class="row">
        <span class="row-icon">${icon("link")}</span>
        <span class="row-text"><b>使用公開網址</b><small>${escapeHTML(pins.title || "")}</small></span>
      </div>`;
  } else {
    html = `<div class="row"><span class="row-icon">${icon("pin")}</span>
      <span class="row-text"><b>還沒設定</b><small>登入或貼公開網址</small></span></div>`;
  }
  $("pnStatus").innerHTML = html;
  $("pnStatus").hidden = !st.loggedIn && !(pins.pins || pins.title) && st.builtIn; // 下面已經有登入那一列
  $("pnLogout")?.addEventListener("click", () => {
    window.api.pinterestLogout();
    window.api.mgrPinsChanged();
    toast("已登出");
    loadPinterest();
  });

  // 打包時就有 Pinterest App 資料 → 只顯示「使用 Pinterest 帳號登入」按鈕
  $("pnQuick").hidden = st.loggedIn || !st.builtIn;
  $("pnLoginWrap").hidden = st.loggedIn || st.builtIn;
  $("pnBoardsWrap").hidden = !st.loggedIn;
  if (st.loggedIn) loadBoards(st.source?.id);
}

async function loadBoards(currentId) {
  $("pnBoards").innerHTML = `<div class="row"><span class="row-text"><small>讀取中…</small></span></div>`;
  const res = await window.api.pinterestBoards();
  if (res.error) {
    $("pnBoards").innerHTML = `<div class="row"><span class="row-text"><b class="err">${escapeHTML(res.error)}</b></span></div>`;
    return;
  }
  const items = [{ id: "all", name: "我存的所有 pin", cover: "" }, ...res.boards];
  $("pnBoards").replaceChildren(...items.map((b) => {
    const row = document.createElement("div");
    row.className = "row clickable" + (b.id === currentId ? " on" : "");
    const thumb = b.cover
      ? `<span class="row-icon thumb" style="background-image:url('${escapeHTML(encodeURI(b.cover).replace(/'/g, "%27"))}')"></span>`
      : `<span class="row-icon">${icon("pin")}</span>`;
    row.innerHTML = `${thumb}
      <span class="row-text"><b>${escapeHTML(b.name)}</b>
        <small>${b.secret ? "私密圖版・" : ""}${b.count != null ? Number(b.count) + " 個 pin" : ""}</small></span>
      ${b.id === currentId ? `<span class="check">${icon("check_circle")}</span>` : ""}`;
    row.addEventListener("click", async () => {
      await window.api.pinterestChoose({ id: b.id, name: b.name });
      window.api.mgrPinsChanged();
      toast(`改成顯示「${b.name}」`);
      loadPinterest();
    });
    return row;
  }));
}

$("pnQuickLogin").addEventListener("click", async () => {
  $("pnQuickLogin").disabled = true;
  $("pnQuickErr").classList.remove("err");
  $("pnQuickErr").textContent = "請在瀏覽器按「允許」，完成後會自動回來";
  const res = await window.api.pinterestLogin("", "");
  $("pnQuickLogin").disabled = false;
  if (res.ok) { window.api.mgrPinsChanged(); toast("登入成功！選一個圖版吧"); loadPinterest(); }
  else { $("pnQuickErr").textContent = res.error; $("pnQuickErr").classList.add("err"); }
});
$("pnCopy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("pnRedirect").textContent); toast("已複製"); }
  catch { toast("複製失敗，請手動選取"); }
});
$("pnLogin").addEventListener("click", async () => {
  $("pnLoginErr").textContent = "";
  $("pnLogin").disabled = true;
  $("pnLoginMsg").textContent = "請在瀏覽器按「允許」，完成後會自動回來";
  const res = await window.api.pinterestLogin($("pnAppId").value, $("pnSecret").value);
  $("pnLogin").disabled = false;
  $("pnSecret").value = "";
  $("pnLoginMsg").textContent = "到瀏覽器按「允許」就完成";
  if (res.ok) { window.api.mgrPinsChanged(); toast("登入成功！選一個圖版吧"); loadPinterest(); }
  else $("pnLoginErr").textContent = res.error;
});
$("pnUrlSave").addEventListener("click", async () => {
  $("pnUrlErr").textContent = "";
  $("pnUrlSave").disabled = true;
  const res = await window.api.setPinterest($("pnUrl").value);
  $("pnUrlSave").disabled = false;
  if (res.needSetup || res.error) { $("pnUrlErr").textContent = res.error || "網址不對"; return; }
  window.api.mgrPinsChanged();
  toast("已套用");
  loadPinterest();
});

/* ───────── Google 日曆：登入帳號 ───────── */
async function loadGoogle() {
  const st = await window.api.googleStatus();
  const box = $("gAccount");
  $("gCalsWrap").hidden = true;

  if (!st.configured) {
    box.innerHTML = `<div class="row"><span class="row-icon">${icon("calendar")}</span>
      <span class="row-text"><b>這個版本還不能用 Google 帳號登入</b>
      <small>設定步驟在 README</small></span></div>`;
    return;
  }
  if (!st.loggedIn) {
    box.innerHTML = `<div class="row">
      <span class="row-text"><b>還沒登入</b><small id="gMsg"></small></span>
      <button class="btn small signin" id="gLogin"><span class="g">G</span>登入 Google</button></div>`;
    $("gLogin").addEventListener("click", async () => {
      $("gLogin").disabled = true;
      $("gMsg").textContent = "請在瀏覽器登入並按「允許」，完成後會自動回來";
      const r = await window.api.googleLogin();
      if (r.ok) { toast("登入成功"); loadGoogle(); }
      else { $("gLogin").disabled = false; $("gMsg").textContent = r.error; $("gMsg").classList.add("err"); }
    });
    return;
  }

  box.innerHTML = `<div class="row">
      <span class="row-icon">${icon("check_circle")}</span>
      <span class="row-text"><b>已登入 Google</b><small>${escapeHTML(st.email)}</small></span>
      <button class="btn small ghost" id="gLogout">${icon("logout")}登出</button></div>`;
  $("gLogout").addEventListener("click", async () => {
    await window.api.googleLogout();
    toast("已登出 Google");
    loadGoogle();
  });

  $("gCalsWrap").hidden = false;
  $("gCals").innerHTML = `<div class="row"><span class="row-text"><small>讀取中…</small></span></div>`;
  const res = await window.api.googleCalendars();
  if (res.error) {
    $("gCals").innerHTML = `<div class="row"><span class="row-text"><b class="err">${escapeHTML(res.error)}</b></span></div>`;
    return;
  }
  $("gCals").replaceChildren(...res.calendars.map((c) => {
    const row = document.createElement("label");
    row.className = "row";
    row.innerHTML = `<span class="dot" style="background:${escapeHTML(c.color)}"></span>
      <span class="row-text"><b>${escapeHTML(c.name)}</b>${c.primary ? "<small>主要日曆</small>" : ""}</span>
      <input type="checkbox" class="switch" ${c.on ? "checked" : ""} />`;
    row.querySelector("input").addEventListener("change", async (e) => {
      await window.api.googleChoose(c.id, e.target.checked);
      toast(e.target.checked ? `會顯示「${c.name}」` : `不顯示「${c.name}」`);
    });
    return row;
  }));
}

/* ───────── Spotify：登入帳號 ───────── */
async function loadSpotify() {
  const st = await window.api.spotifyStatus();
  const box = $("spAccount");
  $("spRedirect").textContent = st.redirect;
  if (st.loggedIn) {
    $("spSetup").hidden = true;
    // 舊版登入的沒有「讀取正在播放」的權限：請他重新登入一次（不用先登出）
    const again = st.needsRelogin ? `<div class="row">
        <span class="row-text"><b>重新登入一次，就能顯示正在播的歌</b>
          <small id="spMsg"></small></span>
        <button class="btn small signin" id="spLogin">${icon("login")}重新登入</button></div>` : "";
    box.innerHTML = `<div class="row">
        <span class="row-icon">${icon("check_circle")}</span>
        <span class="row-text"><b>已登入 Spotify</b><small>${escapeHTML(st.name || "")}</small></span>
        <button class="btn small ghost" id="spLogout">${icon("logout")}登出</button></div>${again}`;
    $("spLogout").addEventListener("click", async () => {
      await window.api.spotifyLogout();
      toast("已登出 Spotify");
      loadSpotify();
    });
    if (st.needsRelogin) bindSpLogin();
    return;
  }
  const ready = !!(st.clientId || st.builtIn);
  $("spSetup").hidden = !!st.builtIn && !st.clientId;
  if (document.activeElement !== $("spClientId")) $("spClientId").value = st.clientId || "";
  box.innerHTML = `<div class="row">
      <span class="row-text"><b>${ready ? "還沒登入" : "先完成下面 3 步"}</b>
        <small id="spMsg">${ready ? "登入後，沒播歌時會顯示你常聽的" : ""}</small></span>
      <button class="btn small signin" id="spLogin" ${ready ? "" : "disabled"}>${icon("login")}登入 Spotify</button></div>`;
  bindSpLogin();
}
function bindSpLogin() {
  $("spLogin").addEventListener("click", async () => {
    $("spLogin").disabled = true;
    $("spMsg").textContent = "請在瀏覽器登入並按「同意」，完成後會自動回來";
    const r = await window.api.spotifyLogin();
    if (r.ok) { toast("登入成功"); loadSpotify(); }
    else { $("spLogin").disabled = false; $("spMsg").textContent = r.error; $("spMsg").classList.add("err"); }
  });
}
$("spSaveId").addEventListener("click", async () => {
  const id = $("spClientId").value.trim();
  if (id && !/^[0-9a-f]{32}$/i.test(id)) { toast("Client ID 應該是 32 個英文和數字"); return; }
  await window.api.spotifyClientId(id);
  toast(id ? "已儲存，可以登入了" : "已清除");
  loadSpotify();
});
$("spCopy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("spRedirect").textContent); toast("已複製"); }
  catch { toast("複製失敗，請手動選取"); }
});
$("spOpenDash").addEventListener("click", () => window.api.mgrOpenUrl("https://developer.spotify.com/dashboard"));

/* ───────── 天氣 ───────── */
function renderCity() {
  $("weatherAuto").checked = state.settings.weatherAuto !== false;
  const li = state.locate || {};
  $("locMsg").textContent = li.error ? `定位失敗：${li.error}`
    : state.settings.weatherAuto === false ? "手動選的城市"
    : li.source === "ip" ? "大概位置，打開 Windows 的「位置」權限會比較準"
    : "自動定位";
  const c = state.settings.city;
  $("cityName").textContent = c.name;
}

$("citySearch").addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = $("cityInput").value.trim();
  if (!q) return;
  const box = $("cityResults");
  box.hidden = false;
  box.innerHTML = `<div class="row"><span class="row-text"><small>搜尋中…</small></span></div>`;
  try {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&language=zh&format=json`;
    const data = await (await fetch(url)).json();
    const results = data.results || [];
    if (results.length === 0) {
      box.innerHTML = `<div class="row"><span class="row-text"><b>找不到「${escapeHTML(q)}」</b><small>換個寫法試試，例如英文名稱</small></span></div>`;
      return;
    }
    box.replaceChildren(...results.map((r) => {
      const row = document.createElement("div");
      row.className = "row clickable";
      const where = [r.admin1, r.country].filter(Boolean).join("・");
      row.innerHTML = `<span class="row-icon">${icon("location_on")}</span>
        <span class="row-text"><b>${escapeHTML(r.name)}</b><small>${escapeHTML(where)}</small></span>`;
      row.addEventListener("click", async () => {
        await save({ weatherAuto: false, city: { name: r.name, lat: r.latitude, lon: r.longitude } }, `天氣改成 ${r.name}`);
        box.hidden = true;
        $("cityInput").value = "";
      });
      return row;
    }));
  } catch {
    box.innerHTML = `<div class="row"><span class="row-text"><b class="err">連不到網路</b></span></div>`;
  }
});

$("weatherAuto").addEventListener("change", (e) =>
  save({ weatherAuto: e.target.checked }, e.target.checked ? "會自動定位" : "不自動定位"));
$("locateNow").addEventListener("click", async () => {
  $("locateNow").disabled = true;
  $("locMsg").textContent = "定位中…（最多十幾秒）";
  const r = await window.api.weatherLocate();
  $("locateNow").disabled = false;
  state = await window.api.mgrGet();
  render();
  if (r.ok) toast(`現在在 ${r.city.name}`);
});

/* ───────── 一般 ───────── */
function renderGeneral() {
  $("autostart").checked = state.autostart;
  $("desktopLayer").checked = state.desktopLayer;
  $("dataFolder").textContent = state.dataFolder;
  $("version").textContent = state.version;
}
$("autostart").addEventListener("change", (e) =>
  save({ autostart: e.target.checked }, e.target.checked ? "開機時會自動啟動" : "已關閉自動啟動"));
$("desktopLayer").addEventListener("change", (e) =>
  save({ desktopLayer: e.target.checked }, e.target.checked ? "小組件放回桌面那一層" : "小組件不再固定在桌面那一層"));
$("openFolder").addEventListener("click", () => window.api.mgrOpenFolder());
$("quitApp").addEventListener("click", () => window.api.mgrQuit());

/* 更新 */
function renderUpdate(u) {
  const msg = $("updateMsg"), btn = $("updateBtn");
  btn.disabled = false;
  btn.className = "btn small ghost";
  btn.textContent = "檢查更新";
  if (!u.packaged) { msg.textContent = "開發模式不會自動更新"; btn.disabled = true; return; }
  switch (u.state) {
    case "checking": msg.textContent = "檢查中…"; btn.disabled = true; break;
    case "latest": msg.textContent = "已經是最新版"; break;
    case "downloading": msg.textContent = `正在下載新版 ${u.version}…${u.progress ? u.progress + "%" : ""}`; btn.disabled = true; break;
    case "ready":
      msg.textContent = `新版 ${u.version} 下載好了，關掉程式時會自動裝好`;
      btn.className = "btn small";
      btn.textContent = "立即重新啟動並更新";
      break;
    case "error": msg.textContent = "檢查更新失敗：" + u.error; break;
    default: msg.textContent = "會自動檢查";
  }
}
$("updateBtn").addEventListener("click", async () => {
  const u = await window.api.updateGet();
  if (u.state === "ready") window.api.updateInstall();
  else window.api.updateCheck();
});
window.api.onUpdate?.((u) => window.api.updateGet().then(renderUpdate));
window.api.updateGet?.().then(renderUpdate);

/* ───────── 開始 ───────── */
function render() {
  renderWidgets();
  renderLook();
  renderBluetooth();
  renderCity();
  renderGeneral();
  renderWeatherSource();
  renderPinInterval();
  renderWorldClocks();
}
// 從小組件右鍵改了大小、或日曆更新時，重新讀一次
window.api.onMgrRefresh?.(async () => { state = await window.api.mgrGet(); render(); });

(async () => {
  state = await window.api.mgrGet();
  render();
  go(params.get("section") || "widgets");
})();

/* ───────── 天氣資料來源：Open-Meteo／中央氣象署 ───────── */
function renderWeatherSource() {
  const src = state.weatherSource || "openmeteo";
  document.querySelectorAll('input[name="wsrc"]').forEach((r) => (r.checked = r.value === src));
  $("cwaBox").hidden = src !== "cwa";
  if (src === "cwa" && !$("cwaMsg").dataset.set) {
    $("cwaMsg").textContent = state.cwaHasKey ? "已設定" : "註冊後到「會員資訊」複製過來";
  }
}
document.querySelectorAll('input[name="wsrc"]').forEach((r) => r.addEventListener("change", () => {
  state.weatherSource = r.value;
  renderWeatherSource();
  save({ weatherSource: r.value }, r.value === "cwa" ? (state.cwaHasKey ? "改用中央氣象署" : "請貼上授權碼") : "改用 Open-Meteo");
}));
$("cwaSite").addEventListener("click", () => window.api.mgrOpenUrl("https://opendata.cwa.gov.tw/user/authkey"));
$("cwaForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const key = $("cwaKey").value.trim();
  if (!key && !state.cwaHasKey) return;
  $("cwaMsg").dataset.set = "1";
  $("cwaMsg").textContent = "測試中…";
  const r = await window.api.weatherCwaTest(key);
  $("cwaKey").value = "";
  if (r.ok) {
    state.cwaHasKey = true;
    $("cwaMsg").textContent = `可以用了：${r.place} ${Math.round(r.temp)}°，${r.desc}`;
    save({ weatherSource: "cwa" });
  } else {
    $("cwaMsg").textContent = `沒成功：${r.error}`;
  }
});

/* ───────── Pinterest 換圖間隔（10～120 分鐘） ───────── */
function renderPinInterval() { $("pnInterval").value = String(state.settings.pinInterval || 30); }
$("pnInterval").addEventListener("change", (e) => save({ pinInterval: Number(e.target.value) }, "已套用"));

/* ───────── 世界時鐘的 4 個城市 ───────── */
const WORLD_CITIES = [
  ["台北", "Asia/Taipei"], ["東京", "Asia/Tokyo"], ["首爾", "Asia/Seoul"], ["上海", "Asia/Shanghai"], ["香港", "Asia/Hong_Kong"],
  ["新加坡", "Asia/Singapore"], ["曼谷", "Asia/Bangkok"], ["杜拜", "Asia/Dubai"], ["新德里", "Asia/Kolkata"],
  ["雪梨", "Australia/Sydney"], ["墨爾本", "Australia/Melbourne"], ["奧克蘭", "Pacific/Auckland"],
  ["倫敦", "Europe/London"], ["巴黎", "Europe/Paris"], ["柏林", "Europe/Berlin"], ["阿姆斯特丹", "Europe/Amsterdam"],
  ["蘇黎世", "Europe/Zurich"], ["莫斯科", "Europe/Moscow"], ["伊斯坦堡", "Europe/Istanbul"],
  ["紐約", "America/New_York"], ["多倫多", "America/Toronto"], ["芝加哥", "America/Chicago"], ["丹佛", "America/Denver"],
  ["洛杉磯", "America/Los_Angeles"], ["舊金山", "America/Los_Angeles"], ["溫哥華", "America/Vancouver"],
  ["檀香山", "Pacific/Honolulu"], ["墨西哥城", "America/Mexico_City"], ["聖保羅", "America/Sao_Paulo"],
  ["開羅", "Africa/Cairo"], ["約翰尼斯堡", "Africa/Johannesburg"],
];
function renderWorldClocks() {
  const list = state.settings.worldClocks || [];
  $("worldList").replaceChildren(...[0, 1, 2, 3].map((i) => {
    const row = document.createElement("div");
    row.className = "row";
    const cur = list[i] || {};
    row.innerHTML = `<span class="row-text"><b>${["左上", "右上", "左下", "右下"][i]}</b></span>
      <select class="select" aria-label="${["左上", "右上", "左下", "右下"][i]}的城市">${WORLD_CITIES.map(([n, tz]) => `<option value="${n}|${tz}" ${n === cur.name && tz === cur.tz ? "selected" : ""}>${n}</option>`).join("")}</select>`;
    row.querySelector("select").addEventListener("change", (e) => {
      const next = [0, 1, 2, 3].map((k) => ({ ...(state.settings.worldClocks || [])[k] }));
      const [name, tz] = e.target.value.split("|");
      next[i] = { name, tz };
      save({ worldClocks: next }, `已改成${name}`);
    });
    return row;
  }));
}

/* ───────── iPhone、iPad 電量（捷徑） ───────── */
const PH_STATUS = { on: "還沒收到過", starting: "啟動中…", off: "關閉", busy: "連接埠被別的程式用了，重開電腦再試", error: "開不起來，看一下 debug.log" };
const KIND_NAME = { iphone: "iPhone", ipad: "iPad" };
let lastPhoneInfo;
function renderPhone(info) {
  if (!info) return;
  lastPhoneInfo = info;
  $("phOn").checked = info.on;
  const kind = $("phKind").value, dev = info.devices[kind], last = dev.last;
  $("phBox").hidden = !info.on;
  const warning = Object.values(info.devices).map(d => d.conflict).filter(Boolean).join(" ");
  $("phWarning").hidden = !warning;
  $("phConflict").textContent = warning;
  $("phBinding").textContent = KIND_NAME[kind] + (last ? " 已綁定" : " 尚未綁定");
  $("phUnbind").disabled = !last;
  let st = PH_STATUS[info.status] || info.status;
  if (last && info.status === "on") {
    const t = new Date(last.at), today = t.toDateString() === new Date().toDateString();
    st = [`上次收到 ${t.toLocaleString("zh-TW", { ...(today ? {} : { month: "numeric", day: "numeric" }), hour: "2-digit", minute: "2-digit" })}`,
      last.level != null && `${last.level}%`, last.charging && "充電中", last.present ? "在家" : "不在家，先不顯示"].filter(Boolean).join("・");
  }
  if (dev.removed) st = "捷徑已停用";
  $("phRemoveName").textContent = dev.removed ? `${KIND_NAME[kind]} 的捷徑已停用` : `停用 ${KIND_NAME[kind]} 的捷徑`;
  $("phRemoveNote").textContent = dev.removed ? "" : "忽略這台的捷徑回報";
  $("phRemove").textContent = dev.removed ? "啟用" : "停用";
  $("phRemove").dataset.on = dev.removed ? "" : "1";
  if (info.on && !info.ips.length) st = "找不到這台電腦的 Wi-Fi 位址，先連上 Wi-Fi";
  $("phStatus").textContent = st;
  $("phLevel").textContent = dev.levelUrl;
  $("phPlugName").textContent = KIND_NAME[kind] + " 接上充電器";
  $("phPlug").textContent = dev.plugUrl;
  $("phUnplug").textContent = dev.unplugUrl;
  $("phUnplugName").textContent = KIND_NAME[kind] + " 拔掉充電器";
  $("phPic").hidden = $("phPicClear").hidden = !dev.pic;
  if (dev.pic && $("phPic").src !== dev.pic) $("phPic").src = dev.pic;
  // 網址用名字（glass-widgets.local），連家裡哪個 Wi-Fi 都一樣；萬一名字找不到，才改用 IP
  $("phBackup").textContent = info.ipBase
    ? `網址開頭的 http://${info.name}:${info.port} 換成 ${info.ipBase}（不過電腦換 Wi-Fi 後 IP 可能會變）`
    : "先把電腦連上 Wi-Fi";
}
const phRefresh = () => window.api.phoneInfo?.().then(renderPhone);
phRefresh();
setInterval(() => !$("phBox").hidden && phRefresh(), 5000);
$("phOn").addEventListener("change", async (e) => { renderPhone(await window.api.phoneSet(e.target.checked)); setTimeout(phRefresh, 800); });
$("phKind").addEventListener("change", () => {
  renderPhone(lastPhoneInfo);
  phRefresh();
});
$("phUnbind").addEventListener("click", async () => {
  const kind = $("phKind").value;
  renderPhone(await window.api.phoneUnbind(kind));
  toast(`已解除 ${KIND_NAME[kind]} 綁定，等下次回報`);
});
$("phRemove").addEventListener("click", async (e) => {
  const kind = $("phKind").value, on = !!e.target.dataset.on;
  renderPhone(await window.api.phoneRemove(kind, on));
  toast(on ? `已停用 ${KIND_NAME[kind]} 的捷徑` : "已啟用，等下次回報");
});
$("phPicPick").addEventListener("click", async () => {
  const r = await window.api.phonePic($("phKind").value);
  if (r) toast(r === "ok" ? "已換圖片，下次通知就會用這張" : "這個檔案打不開，換一張 PNG 或 JPG");
  phRefresh();
});
$("phPicClear").addEventListener("click", async () => { await window.api.phonePicClear($("phKind").value); toast("已換回內建的圖"); phRefresh(); });
$("phToken").addEventListener("click", async () => { renderPhone(await window.api.phoneNewToken()); toast("已換新密碼，每台裝置上的網址都要更新"); });
for (const b of document.querySelectorAll("[data-copy]")) b.addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($(b.dataset.copy).textContent); toast("已複製"); } catch { toast("複製失敗"); }
});

/* ───────── 智慧家庭：Philips Hue 配對、選要顯示的燈 ───────── */
async function loadHue() {
  const info = await window.api.hueInfo();
  const box = $("hueBox");
  $("hueItemsWrap").hidden = true;
  if (!info.paired) {
    box.innerHTML = `<div class="row"><span class="row-icon">${icon("home")}</span>
        <span class="row-text"><b>連接 Hue Bridge</b><small id="hueMsg">先按一下 Bridge 的大按鈕，30 秒內按「配對」</small></span>
        <button class="btn small" id="hueFind">搜尋</button></div>
      <div class="row"><input class="grow" id="hueIp" placeholder="Bridge 的 IP，例如 192.168.1.20" spellcheck="false" />
        <button class="btn small" id="huePair">配對</button></div>`;
    $("hueFind").addEventListener("click", async () => {
      $("hueMsg").textContent = "搜尋中…";
      const list = await window.api.hueDiscover();
      if (list.length) { $("hueIp").value = list[0].ip; $("hueMsg").textContent = `找到 Bridge：${list[0].ip}。按一下 Bridge 上的大按鈕，再按「配對」`; }
      else $("hueMsg").textContent = "沒找到。可以在 Hue App →「設定」→「Hue Bridge」→「i」看 IP，手動填進下面";
    });
    $("huePair").addEventListener("click", async () => {
      const ip = $("hueIp").value.trim();
      $("huePair").disabled = true;
      $("hueMsg").textContent = "配對中…還沒按 Bridge 的按鈕的話，現在按（30 秒內）";
      const r = await window.api.huePair(ip);
      $("huePair").disabled = false;
      if (r.ok) { toast("Hue 配對成功"); loadHue(); }
      else $("hueMsg").textContent = r.error;
    });
  } else {
  box.innerHTML = `<div class="row"><span class="row-icon">${icon("check_circle")}</span>
      <span class="row-text"><b>已連接 Hue Bridge</b><small>${escapeHTML(info.ip)}</small></span>
      <button class="btn small ghost" id="hueUnpair">${icon("logout")}解除配對</button></div>`;
  $("hueUnpair").addEventListener("click", async () => { await window.api.hueUnpair(); toast("已解除配對"); loadHue(); });

  }
  // Matter（Tapo 冷氣、電扇…）
  const mi = await window.api.matterInfo();
  $("matterBox").innerHTML = mi.paired
    ? `<div class="row"><span class="row-icon">${icon("check_circle")}</span>
        <span class="row-text"><b>已加入 Matter 設備</b></span>
        <button class="btn small ghost" id="matterUnpair">${icon("logout")}全部移除</button></div>`
    : "";
  $("matterBox").innerHTML += `<div class="row"><input class="grow" id="matterCode" placeholder="11 碼配對碼，例如 3497-011-2332" spellcheck="false" />
      <button class="btn small" id="matterPair">配對</button></div>
    <div class="row"><span class="row-text"><small id="matterMsg">iPhone「家庭」App → 長按設備 → 最下面「開啟配對模式」→ 複製配對碼</small></span></div>`;
  $("matterPair").addEventListener("click", async () => {
    $("matterPair").disabled = true;
    $("matterMsg").textContent = "配對中…（大概 30 秒～1 分鐘）";
    const r = await window.api.matterPair($("matterCode").value);
    $("matterPair").disabled = false;
    if (r.ok) { toast("Matter 設備加入了"); loadHue(); }
    else $("matterMsg").textContent = r.error;
  });
  $("matterUnpair")?.addEventListener("click", async () => {
    if (!confirm("從 Glass Widgets 移除所有 Matter 設備？（iPhone 家庭、Tapo App 不受影響）")) return;
    await window.api.matterUnpair();
    toast("已移除");
    loadHue();
  });
  if (!info.paired && !mi.paired) return;
  const d = await window.api.homeGet();
  $("hueItemsWrap").hidden = false;
  if (!d.items) { $("hueItems").innerHTML = `<div class="row"><span class="row-text"><b class="err">${escapeHTML(d.error || "讀不到")}</b></span></div>`; return; }
  homeEditor(d.items, info);
}

/* 方塊編輯：上面只列已經在小組件上的（拖曳排序、✕ 拿掉），下面用小方格找其他的來加（搜尋、分類） */
let homeFind = { q: "", kind: "all" }; // 重新讀取時記得剛剛搜尋什麼
const HOME_KINDS = [["all", "全部", () => true], ["scene", "場景", (it) => it.kind === "scene"], ["light", "燈", (it) => ["light", "room", "off"].includes(it.kind)], ["device", "設備", (it) => ["ac", "fan", "switch"].includes(it.kind)]];
function homeEditor(all, info) {
  const hidden = { ...(info.hidden || {}) };
  const sceneMode = { ...(info.sceneMode || {}) };
  const icons = { ...(info.icons || {}) };
  const MODES = [["auto", "照 Hue App", null], ["static", "靜態", null], ["slow", "動態・慢", 0.25], ["mid", "動態・中", 0.55], ["fast", "動態・快", 0.9]];
  const modeKey = (m) => (!m || m.mode === "auto" ? "auto" : m.mode !== "dynamic" ? "static" : m.speed < 0.4 ? "slow" : m.speed < 0.75 ? "mid" : "fast");
  // 順序跟小組件一樣：排過的照排的，沒排過的燈→房間→場景→全部關閉（冷氣、電扇在最後）
  const ord = info.order || [];
  const rank = (it) => { const i = ord.indexOf(it.id); return i < 0 ? 1e4 + ({ light: 0, room: 1000, scene: 2000, off: 3000 }[it.kind] ?? 4000) : i; };
  let items = [...all].sort((a, b) => rank(a) - rank(b));
  const shown = () => items.filter((it) => !hidden[it.id]);
  const rest = () => items.filter((it) => hidden[it.id]);
  const rooms = new Set(all.map((it) => it.room).filter(Boolean));
  const roomOf = (it) => (rooms.size > 1 && it.room ? it.room : ""); // 只有一個房間就不用每個都寫
  const saveList = (msg) => { window.api.huePrefs({ hidden, order: items.map((it) => it.id) }); paint(); toast(msg); };
  const reorder = (ids) => {
    const byId = new Map(items.map((it) => [it.id, it]));
    items = [...ids.map((id) => byId.get(id)), ...rest()];
    saveList("順序改好了");
  };

  const shownRow = (it, i, n) => {
    const row = document.createElement("div");
    row.className = "row";
    row.dataset.id = it.id;
    const name = escapeHTML(it.name), room = roomOf(it);
    const modeSel = it.kind === "scene" && !it.smart && it.canDynamic
      ? `<select class="select small" aria-label="${name}的播放方式">${MODES.map(([k, label]) => `<option value="${k}" ${modeKey(sceneMode[it.id]) === k ? "selected" : ""}>${label}</option>`).join("")}</select>` : "";
    row.innerHTML = `<span class="drag" title="按住拖曳排序">⋮⋮</span><button class="row-icon icon-pick" title="換圖示" aria-label="換${name}的圖示"></button>
      <span class="row-text"><b>${name}</b>${room ? `<small>${escapeHTML(room)}</small>` : ""}</span>${modeSel}
      <span class="move"><button title="往前" aria-label="${name}往前" ${i === 0 ? "disabled" : ""}>↑</button><button title="往後" aria-label="${name}往後" ${i === n - 1 ? "disabled" : ""}>↓</button></span>
      <button class="dev-x" title="從小組件拿掉" aria-label="拿掉${name}"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15"/></svg></button>`;
    const pick = row.querySelector(".icon-pick");
    const paintIcon = () => {
      pick.innerHTML = homeIconHTML(homeIconName(it, icons));
      pick.style.setProperty("--tint", homeIconColor(it, icons) || "#636366");
    };
    paintIcon();
    pick.addEventListener("click", () => openIconPicker(it, icons[it.id] || "", async (v) => {
      if (v) icons[it.id] = v; else delete icons[it.id];
      paintIcon();
      await window.api.huePrefs({ icons });
      toast(`「${it.name}」換圖示了`);
    }));
    row.querySelectorAll(".move button").forEach((b, k) => b.addEventListener("click", () => {
      const ids = shown().map((x) => x.id), to = i + (k ? 1 : -1);
      [ids[i], ids[to]] = [ids[to], ids[i]];
      reorder(ids);
    }));
    row.querySelector(".dev-x").addEventListener("click", () => { hidden[it.id] = true; saveList(`拿掉「${it.name}」了`); });
    row.querySelector("select")?.addEventListener("change", async (e) => {
      const [k, label, speed] = MODES.find(([key]) => key === e.target.value);
      sceneMode[it.id] = k === "auto" ? { mode: "auto" } : speed == null ? { mode: "static" } : { mode: "dynamic", speed };
      await window.api.huePrefs({ sceneMode });
      toast(`「${it.name}」改成${label}，下次點場景時套用`);
    });
    return row;
  };

  const paintRest = () => {
    const q = homeFind.q.trim().toLowerCase();
    const test = HOME_KINDS.find(([k]) => k === homeFind.kind)[2];
    const found = rest().filter((it) => test(it) && (!q || `${it.name} ${it.room || ""}`.toLowerCase().includes(q)));
    $("hueKinds").querySelectorAll("button").forEach((b) => { b.classList.toggle("on", b.dataset.kind === homeFind.kind); b.setAttribute("aria-pressed", b.dataset.kind === homeFind.kind); });
    $("hueMore").replaceChildren(...found.map((it) => {
      const b = document.createElement("button");
      b.className = "add-tile";
      b.title = `加入「${it.name}」`;
      b.innerHTML = `${homeIconHTML(homeIconName(it, icons))}<span><b>${escapeHTML(it.name)}</b>${roomOf(it) ? `<small>${escapeHTML(roomOf(it))}</small>` : ""}</span><i aria-hidden="true">＋</i>`;
      b.querySelector("svg")?.style.setProperty("fill", homeIconColor(it, icons) || "#636366");
      b.addEventListener("click", () => {
        delete hidden[it.id];
        items = [...shown().filter((x) => x !== it), it, ...rest()]; // 新加的放在最後一格
        saveList(`加入「${it.name}」了`);
      });
      return b;
    }));
    $("hueNone").hidden = found.length > 0;
    $("hueNone").textContent = q ? `找不到「${homeFind.q.trim()}」` : "都已經在小組件上了";
  };
  const paint = () => {
    const list = shown();
    $("hueCount").textContent = `${list.length} 個`;
    $("hueClear").hidden = list.length === 0;
    if (list.length) $("hueItems").replaceChildren(...list.map((it, i) => shownRow(it, i, list.length)));
    else $("hueItems").innerHTML = `<div class="row"><span class="row-text"><small>還沒有方塊，從下面點一個加進來</small></span></div>`;
    paintRest();
  };

  $("hueKinds").innerHTML = HOME_KINDS.filter(([k, , test]) => k === "all" || all.some(test)).map(([k, n]) => `<button data-kind="${k}">${n}</button>`).join("");
  if (!$("hueKinds").querySelector(`[data-kind="${homeFind.kind}"]`)) homeFind.kind = "all";
  $("hueKinds").onclick = (e) => { const k = e.target.closest("[data-kind]")?.dataset.kind; if (k) { homeFind.kind = k; paintRest(); } };
  $("hueFindBox").value = homeFind.q;
  $("hueFindBox").oninput = (e) => { homeFind.q = e.target.value; paintRest(); };
  $("hueClear").onclick = () => {
    if (!confirm("把小組件上的方塊全部拿掉？")) return;
    for (const it of items) hidden[it.id] = true;
    saveList("全部拿掉了，從下面挑喜歡的加回來");
  };
  homeReorder = reorder;
  if (!$("hueItems").dataset.sortable) {
    $("hueItems").dataset.sortable = "1";
    makeSortable($("hueItems"), (ids) => homeReorder(ids));
  }
  paint();
}
let homeReorder = () => {};

/* ───────── 選圖示：照 iPhone「家庭」的「選擇圖像」，上面預覽和 12 個顏色，下面一整片圖示；按勾才套用 ───────── */
function openIconPicker(it, current, done) {
  document.querySelector(".icon-modal")?.remove();
  const opener = document.activeElement;
  let { name, color } = parseHomeIcon(current);
  const m = document.createElement("div");
  m.className = "icon-modal";
  const cell = (k, n) => `<button data-k="${k}" title="${n}" aria-label="${n}">${homeIconHTML(k)}</button>`;
  m.innerHTML = `<div class="icon-sheet" role="dialog" aria-modal="true" aria-label="選擇「${escapeHTML(it.name)}」的圖示">
      <div class="icon-head"><button class="icon-round" data-close title="取消" aria-label="取消"><svg viewBox="0 0 20 20"><path d="M4 4l12 12M16 4L4 16"/></svg></button>
        <span><b>選擇圖示</b><small>${escapeHTML(it.name)}</small></span>
        <button class="icon-round ok" data-ok title="完成" aria-label="完成"><svg viewBox="0 0 20 20"><path d="M3.5 11l4.5 5 8.5-12"/></svg></button></div>
      <div class="icon-scroll">
        <div class="icon-now"></div>
        <div class="icon-colors">${Object.entries(HOME_COLORS).map(([k, [n, c]]) => `<button data-c="${k}" style="--c:${c}" title="${n}" aria-label="${n}"></button>`).join("")}</div>
        <div class="icon-quick"><button data-k="">自動挑圖</button><button data-nocolor>預設顏色</button>
          <label>用自己的照片<input type="file" accept="image/*" /></label></div>
        <div class="icon-grid">${Object.entries(HOME_ICONS).map(([k, [n]]) => cell(k, n)).join("")}${HOME_ICON_EXTRA.map(([k, n]) => cell(k, n)).join("")}</div>
      </div></div>`;
  const paint = () => {
    m.querySelector(".icon-sheet").style.setProperty("--pick", HOME_COLORS[color]?.[1] || "#636366");
    m.querySelector(".icon-now").innerHTML = homeIconHTML(name || homeAutoIcon(it));
    const mark = (b, on) => { b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); };
    m.querySelectorAll("[data-k]").forEach((b) => mark(b, b.dataset.k === name));
    m.querySelectorAll("[data-c]").forEach((b) => { mark(b, b.dataset.c === color); b.disabled = isPhotoIcon(name); });
    mark(m.querySelector("[data-nocolor]"), !color);
  };
  const close = () => { m.remove(); document.removeEventListener("keydown", onKey); opener?.focus?.(); };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  m.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (e.target === m || b?.hasAttribute("data-close")) return close();
    if (!b) return;
    if (b.hasAttribute("data-ok")) { done(isPhotoIcon(name) || !color ? name : `${name || "auto"}.${color}`); return close(); }
    if (b.dataset.k != null) name = b.dataset.k;
    else if (b.dataset.c) color = b.dataset.c;
    else color = "";
    paint();
  });
  m.querySelector("input[type=file]").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try { name = await photoToIcon(f); color = ""; paint(); }
    catch { toast("這張照片讀不了，換一張試試"); }
  });
  paint();
  document.body.append(m);
  m.querySelector(".icon-grid .on")?.scrollIntoView({ block: "nearest" });
  m.querySelector("[data-ok]").focus({ preventScroll: true });
}
// 照片縮成 128×128（從中間裁成正方形），存成小小的 JPEG
function photoToIcon(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = c.height = 128;
      const s = Math.min(img.width, img.height);
      c.getContext("2d").drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 128, 128);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("bad image")); };
    img.src = url;
  });
}
