// 整個主螢幕只有這一個透明視窗，所有小組件（和疊放）都畫在這裡。
// - 每個小組件是一個「實例」：自己的位置、大小、內容，用自己的元素，不靠全域 id
// - 內容只在真的有變的時候才重畫（以前每 6 秒整個重畫一次，入場動畫重播，看起來會閃）
// - 拖動只是在畫面裡移動，放開時自動對齊格子；不會再動到視窗本身
// - 視窗平常點得穿，滑鼠移到小組件上時才接收滑鼠

// window.api 由 preload 提供（不能再用 const api 宣告一次，會整個檔案出錯）
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const SIZES = { s: [170, 170], m: [356, 170], l: [356, 356] };
const CELL = 186;   // 170 + 16 間距（最小）
const MARGIN = 24;  // 離螢幕邊緣（上下左右都一樣）
// 格子：跟 iPhone 主畫面一樣把整個螢幕排滿，上下左右都剛好離邊 24px。
// 做法是把小組件「中間的間距」稍微撐開（16px 起跳），中、大尺寸跟著多佔一個間距
// 注意：中、大尺寸（SIZES.m／SIZES.l）會被這裡改掉，要在第一次收到 host:init 之後才準
const TILE = SIZES.s[0], MIN_GAP = CELL - TILE, MAX_GAP = 40;
const grid = { ox: 0, oy: 0, px: CELL, py: CELL };
function computeGrid() {
  const fit = (len) => {
    const n = Math.max(1, Math.floor((len - 2 * MARGIN + MIN_GAP) / CELL));
    const gap = n > 1 ? Math.min(MAX_GAP, (len - 2 * MARGIN - TILE * n) / (n - 1)) : MIN_GAP;
    return { o: Math.round((len - TILE * n - gap * (n - 1)) / 2), p: TILE + gap };
  };
  const x = fit(hostRect.width), y = fit(hostRect.height);
  Object.assign(grid, { ox: x.o, oy: y.o, px: x.p, py: y.p });
  SIZES.m[0] = SIZES.l[0] = Math.round(TILE + x.p);
  SIZES.l[1] = Math.round(TILE + y.p);
}
const BLEED = 48;   // 模糊的桌布多留的邊（不然邊緣會變淡）

// 只有內容真的變了才換（不重播動畫、不閃）
function setHTML(el, html) {
  if (el.__html === html) return false;
  el.innerHTML = html;
  el.__html = html;
  return true;
}

/* ───────── 透明度 ───────── */
const setTint = (v) => document.body.style.setProperty("--t", String(Math.min(100, Math.max(0, Number(v))) / 100));
setTint(30);
api.onTint?.(setTint);
// 背景：全彩（跟著 Windows 深淺色）／透明 Clear／原色玻璃／深色／淺色／不同色調
// 不同色調＝玻璃＋桌布主色；透明模式依桌布亮度換字色
let bgStyle = "glass";
const setBackground = (b) => {
  const style = typeof b === "string" ? b : b?.style || "glass";
  const override = style === "clear" && ["light", "dark"].includes(b?.clearTone);
  const light = override ? b.clearTone === "light" : !!b?.light;
  if (bgStyle === "clear" && style !== "clear") ClearLens.reset();
  bgStyle = style;
  const cls = style === "auto" ? (light ? "light" : "dark") : ["dark", "light"].includes(style) ? style : "glass";
  const bc = document.body.classList;
  bc.remove("bg-glass", "bg-dark", "bg-light");
  bc.add(`bg-${cls}`);
  bc.toggle("clear-mode", style === "clear");
  bc.toggle("tinted", style === "tinted");
  bc.toggle("sys-light", light);
  if (typeof instances !== "undefined") for (const inst of instances.values()) updateInk(inst);
};
document.body.classList.add("bg-glass");
const lightUI = () => document.body.classList.contains("bg-light") || document.body.classList.contains("bg-glass") && document.body.classList.contains("sys-light");
api.onBackground?.(setBackground);
function setFont({ fontWeight, boldText }) {
  document.body.style.setProperty("--fw", String(fontWeight));
  document.body.classList.toggle("bold-text", boldText === true);
}
api.onFont?.(setFont);

/* ───────── 日期小工具 ───────── */
const WEEK = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
const WEEK_SHORT = ["日", "一", "二", "三", "四", "五", "六"];
const LUNAR_DAYS = ["", "初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十",
  "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十",
  "廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十"];
const lunarFmt = (() => { try { return new Intl.DateTimeFormat("zh-TW-u-ca-chinese", { month: "long", day: "numeric" }); } catch { return null; } })();
function lunar(d) {
  if (!lunarFmt) return { month: "", day: "" };
  const parts = lunarFmt.formatToParts(d);
  return {
    month: parts.find((p) => p.type === "month")?.value || "",
    day: LUNAR_DAYS[Number(parts.find((p) => p.type === "day")?.value)] || "",
  };
}
const pad = (n) => String(n).padStart(2, "0");
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/* ───────── 共用資料（從主程式來） ───────── */
const store = {
  devices: [], batteryPrefs: { hidden: {}, order: [] }, pc: null,
  cal: null, pins: null, city: null, weather: null, weatherError: false,
};
const instances = new Map(); // key → 實例
let paused = false;

// 某種資料變了 → 重畫用到它的小組件
// 一個小組件出錯不能讓其他小組件跟著不見
function renderPane(kind, pane, inst) {
  try { WIDGETS[kind].render(pane, inst); } catch (err) { console.error(kind, err); }
}
function refresh(...kinds) {
  if (paused) return;
  for (const inst of instances.values()) for (const [kind, pane] of inst.panes) if (kinds.includes(kind)) renderPane(kind, pane, inst);
}

/* ───────── 桌布（毛玻璃後面那層） ───────── */
let hostRect = { x: 0, y: 0, width: 0, height: 0 };
let wall = null;
let wallRect = null; // 桌布在這個視窗裡的位置和大小

function computeWallRect(area, scale) {
  if (!wall || wall.mode === "color") return null;
  const iw = wall.width / scale, ih = wall.height / scale;
  let w = area.width, h = area.height;
  if (wall.mode === "fill" || wall.mode === "span") {
    const k = Math.max(area.width / iw, area.height / ih); w = iw * k; h = ih * k;
  } else if (wall.mode === "fit") {
    const k = Math.min(area.width / iw, area.height / ih); w = iw * k; h = ih * k;
  } else if (wall.mode === "center" || wall.mode === "tile") {
    w = iw; h = ih;
  }
  const x = (wall.mode === "tile" ? area.x : area.x + (area.width - w) / 2) - hostRect.x;
  const y = (wall.mode === "tile" ? area.y : area.y + (area.height - h) / 2) - hostRect.y;
  return { x, y, w, h };
}

function layoutBackdrop(inst, x = inst.x, y = inst.y) {
  const st = inst.backdrop.style;
  inst.el.classList.toggle("no-wall", !wall);
  if (!wall) { st.display = "none"; updateInk(inst, x, y); return; }
  st.display = "";
  if (wall.mode === "color") { st.background = wall.color; updateInk(inst, x, y); return; }
  if (!wallRect) return;
  st.backgroundImage = `url("${wall.url}")`;
  st.backgroundRepeat = wall.mode === "tile" ? "repeat" : "no-repeat";
  st.backgroundSize = `${wallRect.w}px ${wallRect.h}px`;
  st.backgroundPosition = `${wallRect.x - x + BLEED}px ${wallRect.y - y + BLEED}px`;
  updateInk(inst, x, y);
}

// 彈出視窗（家庭控制、新增行程）也是液態玻璃：後面放一塊模糊的桌布，跟小組件一樣
function fitPopGlass(el, x, y) {
  x += view.x; // 面板的位置是視窗裡的，換成整個螢幕上的
  let clip = el.querySelector(":scope > .pop-glass");
  if (!clip) {
    clip = document.createElement("div");
    clip.className = "pop-glass";
    clip.innerHTML = `<div class="backdrop"></div>`;
    el.prepend(clip);
  }
  const st = clip.firstChild.style;
  if (!wall) { st.display = "none"; return; }
  st.display = "";
  if (wall.mode === "color") { st.background = wall.color; return; }
  if (!wallRect) return;
  st.backgroundImage = `url("${wall.url}")`;
  st.backgroundRepeat = wall.mode === "tile" ? "repeat" : "no-repeat";
  st.backgroundSize = `${wallRect.w}px ${wallRect.h}px`;
  st.backgroundPosition = `${wallRect.x - x + BLEED}px ${wallRect.y - y + BLEED}px`;
  // 後面的桌布太亮：換成亮玻璃＋黑字（不然白字看不到）
  const l = cardLum({ size: null, w: el.offsetWidth, h: el.offsetHeight }, x, y);
  if (l != null && !document.body.classList.contains("bg-dark")) el.classList.toggle("light", l > 0.58 || lightUI());
}

/* ───────── 玻璃模式：桌布亮的地方換黑字 ─────────
   把桌布縮成很小一張，量每張卡片後面那一塊的平均亮度；亮就加 .on-light（黑字、霧多一點） */
let wallLum = null;
const luma = (r, g, b) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
function loadWallLum() {
  wallLum = null;
  if (!wall) return;
  if (wall.mode === "color") {
    const [r, g, b] = (String(wall.color).match(/\d+/g) || [0, 0, 0]).map(Number);
    wallLum = { flat: luma(r, g, b) };
    for (const inst of instances.values()) updateInk(inst);
    return;
  }
  const img = new Image();
  const url = wall.url;
  img.onload = () => {
    if (wall?.url !== url) return;
    const W = 120, H = Math.max(1, Math.round((W * img.height) / img.width));
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, W, H);
    wallLum = { data: ctx.getImageData(0, 0, W, H).data, W, H };
    for (const inst of instances.values()) updateInk(inst);
  };
  img.src = wall.url;
}
function cardLum(inst, x, y) {
  if (!wallLum) return null;
  if (wallLum.flat != null) return wallLum.flat;
  if (!wallRect) return null;
  const [w, h] = inst.size ? SIZES[inst.size] : [inst.w, inst.h];
  const { data, W, H } = wallLum;
  const u0 = Math.floor(((x - wallRect.x) / wallRect.w) * W), u1 = Math.ceil(((x + w - wallRect.x) / wallRect.w) * W);
  const v0 = Math.floor(((y - wallRect.y) / wallRect.h) * H), v1 = Math.ceil(((y + h - wallRect.y) / wallRect.h) * H);
  let sum = 0, squares = 0, n = 0, R = 0, G = 0, B = 0, sw = 0;
  for (let v = Math.max(0, v0); v < Math.min(H, v1); v++) for (let u = Math.max(0, u0); u < Math.min(W, u1); u++) {
    const i = (v * W + u) * 4, r = data[i], g = data[i + 1], b = data[i + 2];
    const brightness = luma(r, g, b);
    sum += brightness; squares += brightness * brightness; n++;
    // 主色：越鮮豔的像素佔越多份量（不然灰灰的大樓會把藍天蓋掉）
    const wgt = 0.15 + (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
    R += r * wgt; G += g * wgt; B += b * wgt; sw += wgt;
  }
  if (!n) return null;
  cardLum.rgb = [R / sw, G / sw, B / sw];
  // 沿用桌布取樣，估算同一張卡片內的明暗差，不額外讀取像素。
  cardLum.variance = Math.max(0, squares / n - (sum / n) ** 2);
  return sum / n;
}
// 不同色調：把桌布主色調成深色模式的深色／淺色模式的淡色
function tintOf([r, g, b], light) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = Math.round(h * 60 + 360) % 360;
  const l0 = (mx + mn) / 2, s0 = d ? d / (1 - Math.abs(2 * l0 - 1)) : 0;
  const s = Math.round(Math.min(0.6, Math.max(0.18, s0)) * 100);
  return light ? `hsl(${h} ${s}% 88% / 0.82)` : `hsl(${h} ${s}% 24% / 0.8)`;
}
// 明暗門檻錯開，拖過接近中灰的區域時不反覆換色。
function updateInk(inst, x = inst.x, y = inst.y) {
  cardLum.rgb = null;
  cardLum.variance = 0;
  const l = cardLum(inst, x, y);
  const bc = document.body.classList;
  // 單色模式讓日曆與相片也沿用桌布玻璃。
  const light = bc.contains("bg-light") || bc.contains("sys-light") && !bc.contains("bg-dark");
  const kind = inst.activeKind || inst.kinds[0];
  const solid = bgStyle !== "clear" && (kind === "calendar" || kind === "pinterest");
  const forceGlass = (kind === "battery" || kind === "home") && !bc.contains("bg-glass");
  inst.el.classList.toggle("solid-dark", solid && !light);
  inst.el.classList.toggle("solid-light", solid && light);
  const tinted = bc.contains("tinted");
  const lens = !solid && !tinted && (bc.contains("bg-glass") || forceGlass);
  const classes = inst.el.classList;
  classes.toggle("showing-battery", kind === "battery");
  classes.toggle("glass-force", forceGlass);
  classes.toggle("lens", lens);
  if (kind === "home" && bgStyle !== "clear") classes.toggle("bright-wall", l != null && l > .73);
  if (tinted && !solid) {
    const rgb = cardLum.rgb || (wallLum?.flat != null ? String(wall.color).match(/\d+/g).map(Number) : [60, 70, 90]);
    inst.el.style.setProperty("--tint-bg", tintOf(rgb, light));
  }
  if (bgStyle === "clear") {
    classes.toggle("mixed-wall", cardLum.variance > (classes.contains("mixed-wall") ? .016 : .025));
    const threshold = classes.contains("on-light") ? .40 : .47;
    classes.toggle("on-light", kind !== "battery" && light && l != null && l > threshold);
    classes.toggle("bright-wall", l != null && l > .64);
  } else {
    const threshold = classes.contains("on-light") ? .46 : .53;
    classes.toggle("on-light", lens ? l != null && l > threshold : tinted && !solid && light);
  }

  // 電池與家庭的全彩玻璃共用 Clear 位移圖。只折射桌布，純色背景略過。
  const panel = classes.contains("glass-panel");
  const darkRim = panel && lens && l != null && l < (classes.contains("dark-rim") ? .34 : .28);
  classes.toggle("dark-rim", darkRim);
  const refract = lens && (bgStyle === "clear" || panel) && wall?.url && wall.mode !== "color"
    && typeof SVGFEDisplacementMapElement !== "undefined";
  const [w, h] = SIZES[inst.size];
  const effect = refract ? ClearLens.filter(w, h, panel ? 35 : 23, BLEED, darkRim) : "";
  if (effect !== inst.rim) {
    inst.rim = effect;
    inst.backdrop.style.setProperty("--rim-filter", effect);
  }
}

api.onHostInit?.((d) => {
  const resized = d.host.width !== hostRect.width || d.host.height !== hostRect.height;
  hostRect = d.host;
  if (d.view) { view = d.view; viewWant = `${view.x},${view.width}`; }
  // 換了螢幕：格子重算，已經在桌面上的小組件跟著改大小（重新對齊交給接著來的 host:layout）
  if (resized) {
    ClearLens.reset();
    computeGrid();
    for (const inst of instances.values()) {
      const [w, h] = SIZES[inst.size];
      inst.el.style.width = `${w}px`; inst.el.style.height = `${h}px`;
      for (const [kind, pane] of inst.panes) { pane.__html = null; renderPane(kind, pane, inst); }
    }
  }
  wall = d.wall;
  wallRect = computeWallRect(d.area, d.scale);
  if (!wall || wall.url !== loadWallLum.url || wall.mode === "color") { loadWallLum.url = wall?.url; loadWallLum(); }
  if (d.tint != null) setTint(d.tint);
  if (d.background) setBackground(d.background);
  if (d.fontWeight != null) setFont(d);
  if (d.pinInterval) store.pinInterval = d.pinInterval;
  if (Array.isArray(d.worldClocks)) { store.worldClocks = d.worldClocks; refresh("clock"); }
  for (const inst of instances.values()) placeInstance(inst);
});

/* ───────── 小組件實例 ───────── */
function createInstance(item) {
  const [w, h] = SIZES[item.size];
  const el = document.createElement("div");
  el.className = `card size-${item.size} enter`;
  el.style.width = `${w}px`;
  el.style.height = `${h}px`;
  const backdrop = document.createElement("div");
  backdrop.className = "backdrop";
  el.append(backdrop);

  const inst = { key: item.key, rotate: item.rotate || 0, kinds: item.kinds.filter((k) => WIDGETS[k]), size: item.size, x: item.x, y: item.y, el, backdrop, panes: new Map(), timers: [] };
  const mountPane = (kind, parent) => {
    const pane = document.createElement("div");
    pane.className = `pane ${kind}`;
    parent.append(pane);
    inst.panes.set(kind, pane);
    // 一個小組件出錯不能讓其他小組件跟著不見
    try { WIDGETS[kind].mount?.(pane, inst); WIDGETS[kind].render(pane, inst); } catch (err) { console.error(kind, err); }
  };
  item = { ...item, kinds: item.kinds.filter((k) => WIDGETS[k]) };

  if (item.kinds.length > 1) {
    // 疊放：上下捲動換小組件，右邊小點點表示現在第幾個
    const scroll = document.createElement("div");
    scroll.className = "stack-scroll";
    const dots = document.createElement("div");
    dots.className = "stack-dots";
    el.append(scroll, dots);
    const showPane = (index) => scroll.scrollTo({
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      top: index * scroll.clientHeight,
    });
    item.kinds.forEach((k, index) => {
      mountPane(k, scroll);
      const dot = document.createElement("button");
      dot.type = "button";
      dot.setAttribute("aria-label", "切換到第 " + (index + 1) + " 個小工具");
      dot.addEventListener("click", () => showPane(index));
      dots.append(dot);
    });
    const current = () => Math.round(scroll.scrollTop / Math.max(1, scroll.clientHeight));
    let active = -1;
    const mark = () => {
      const index = current();
      if (active === index || !dots.children[index]) return;
      dots.children[active]?.removeAttribute("aria-current");
      active = index;
      dots.children[index].setAttribute("aria-current", "true");
      dots.dataset.kind = item.kinds[index];
      inst.activeKind = item.kinds[index];
      if (inst.el.isConnected) updateInk(inst);
    };
    scroll.addEventListener("scroll", () => requestAnimationFrame(mark), { passive: true });
    mark();
    if (item.rotate) {
      inst.timers.push(setInterval(() => {
        if (paused || el.matches(":hover")) return;
        showPane((current() + 1) % item.kinds.length);
      }, Math.max(60, Number(item.rotate) || 60) * 1000));
    }
  } else {
    mountPane(item.kinds[0], el);
  }

  const singleKind = inst.kinds.length === 1 && inst.kinds[0];
  if (singleKind === "home" || singleKind === "battery") {
    el.classList.add("glass-panel", singleKind + "-card");
  }
  placeInstance(inst);
  document.body.append(el);
  setTimeout(() => el.classList.remove("enter"), 700); // 入場動畫只播一次
  return inst;
}

// 格線和持久化位置仍用 CSS px。只在繪製時對齊實體像素，避免 125% / 150%
// 縮放下，合成器對整張卡片的文字再次取樣。桌布也使用同一個繪製原點。
function placeInstance(inst) {
  const ratio = window.devicePixelRatio || 1;
  const x = Math.round(inst.x * ratio) / ratio;
  const y = Math.round(inst.y * ratio) / ratio;
  inst.el.style.transform = `translate(${x - view.x}px, ${y}px)`;
  layoutBackdrop(inst, x, y);
}

/* ───────── 省記憶體：視窗只留小組件那幾排 ─────────
   inst.x 一直是「在整個螢幕上的位置」；視窗縮小後，畫的時候再扣掉視窗的左邊界 view.x */
const POP_ROOM = 380; // 旁邊留給彈出面板的空間（最寬 340）
let view = { x: 0, width: 0 };
let viewWant = "";
let viewBusy = Promise.resolve();
let viewTimer = null;
function wantedView() {
  const W = hostRect.width, all = [...instances.values()];
  const x0 = Math.min(...all.map((i) => i.x)), x1 = Math.max(...all.map((i) => i.x + SIZES[i.size][0]));
  if (!all.length) return { x: W - 400, width: 400 };
  const left = Math.max(0, Math.floor((x0 - POP_ROOM) / 20) * 20); // 20 的倍數：縮放 125%、150% 時也剛好在整數像素上
  const right = x1 + POP_ROOM >= W ? W : Math.min(W, Math.ceil((x1 + POP_ROOM) / 20) * 20);
  return right - left > W * 0.8 ? { x: 0, width: W } : { x: left, width: right - left };
}
function setView({ x, width }) {
  const key = `${x},${width}`;
  if (!api.hostView || key === viewWant || !hostRect.width) return;
  viewWant = key;
  viewBusy = viewBusy.then(async () => {
    if (viewWant !== key) return; // 後面又有新的
    view = await api.hostView(x, width) || view;
    for (const inst of instances.values()) { inst.el.classList.remove("snapping"); placeInstance(inst); }
    const frame = () => new Promise((r) => { requestAnimationFrame(r); setTimeout(r, 150); }); // 視窗看不見時 rAF 不會跑
    await frame(); await frame();
    api.hostViewDone();
  }).catch((err) => console.error("view", err));
}
// 拖完、面板關掉之後才縮回去
function fitView(delay = 0) {
  clearTimeout(viewTimer);
  if (!delay) return setView(wantedView());
  viewTimer = setTimeout(() => dragging || homeAdjusting || homePanel || calPanel ? fitView(delay) : setView(wantedView()), delay);
}

function destroyInstance(inst) {
  inst.timers.forEach(clearInterval);
  for (const [kind, pane] of inst.panes) WIDGETS[kind].unmount?.(pane, inst);
  inst.el.remove();
}

api.onHostLayout?.((items) => {
  const keep = new Set();
  for (const item of items) {
    keep.add(item.key);
    const old = instances.get(item.key);
    const same = old && old.size === item.size && old.kinds.join() === item.kinds.join() && (old.rotate || 0) === (item.rotate || 0);
    if (same) {
      if (old.x !== item.x || old.y !== item.y) { old.x = item.x; old.y = item.y; placeInstance(old); }
      continue;
    }
    if (old) { destroyInstance(old); instances.delete(item.key); }
    if (!item.kinds.some((k) => WIDGETS[k])) continue;
    try { instances.set(item.key, createInstance(item)); } catch (err) { console.error(item.key, err); }
  }
  for (const [key, inst] of instances) if (!keep.has(key)) { destroyInstance(inst); instances.delete(key); }
  if (!hasPane("music")) {
    store.media = store.spot = null;
    artColor.clear();
  }
  if (!hasPane("pinterest")) {
    clearTimeout(loadPins.retry);
    store.pins = null;
  }
  syncSecondTimer();
  untangle();
  fitView();
});

// 有小組件疊在一起時（例如改了大小、舊版存的位置），把後面的推到最近的空格並記住
function untangle() {
  if (!hostRect.width) return;
  // 每個小組件先找「自己最近的格子」（不管別人）。離自己的格子越近的越先放，
  // 兩個搶同一格時、離得遠的才往外找空格：本來就排好的不會被擠走
  const all = [...instances.values()].map((inst) => ({ inst, own: snapToGrid(inst, []) }));
  const dist = (e) => Math.hypot(e.own.x - e.inst.x, e.own.y - e.inst.y);
  all.sort((a, b) => dist(a) - dist(b));
  const placed = [];
  for (const { inst, own } of all) {
    const spot = snapToGrid({ size: inst.size, x: own.x, y: own.y }, placed);
    if (spot.x !== inst.x || spot.y !== inst.y) {
      inst.x = spot.x; inst.y = spot.y;
      placeInstance(inst);
      api.hostMove(inst.key, spot.x, spot.y);
    }
    placed.push(inst);
  }
}

/* ───────── 滑鼠：平常點得穿，在小組件上才接收 ───────── */
let interactive = false;
let dragging = null;
function setInteractive(on) {
  if (on === interactive) return;
  interactive = on;
  api.hostInteractive(on);
}
// 拖小組件、或長按調亮度拖到小組件外面時，視窗要繼續收滑鼠，不然放開的那一下會收不到
// 控制面板開著時：滑鼠在小組件或面板上才接收，其他地方照樣點得穿（不會把整個螢幕卡住）
// 控制面板開著時：整個畫面都收滑鼠，點旁邊空白的地方（就算底下是別的視窗）就把面板關掉，像 iPhone 一樣
document.addEventListener("mousemove", (e) => {
  if (dragging || homeAdjusting || calPanel) return;
  setInteractive(!!e.target.closest?.(".card, .hm-pop-box"));
}, { passive: true });
document.addEventListener("mouseleave", () => !dragging && !homeAdjusting && !calPanel && setInteractive(false));

/* ───────── 拖動＋自動對齊 ───────── */
const NO_DRAG = "button, input, a, select, textarea, label";
function instOf(el) {
  const card = el.closest?.(".card");
  for (const inst of instances.values()) if (inst.el === card) return inst;
  return null;
}

document.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || e.target.closest(NO_DRAG)) return;
  const inst = instOf(e.target);
  if (!inst) return;
  dragging = { inst, sx: e.screenX, sy: e.screenY, x: inst.x, y: inst.y, moved: false, target: e.target };
  e.target.setPointerCapture?.(e.pointerId);
  inst.el.classList.add("dragging");
});
document.addEventListener("pointermove", (e) => {
  if (!dragging) return;
  const dx = e.screenX - dragging.sx, dy = e.screenY - dragging.sy;
  if (!dragging.moved && Math.hypot(dx, dy) < 4) return;
  if (!dragging.moved) { clearTimeout(viewTimer); setView({ x: 0, width: hostRect.width }); } // 拖曳時要能放到螢幕任何地方
  dragging.moved = true;
  const { inst } = dragging;
  inst.x = dragging.x + dx;
  inst.y = dragging.y + dy;
  placeInstance(inst);
});
document.addEventListener("pointerup", (e) => {
  if (!dragging) return;
  const { inst, moved, target } = dragging;
  dragging = null;
  inst.el.classList.remove("dragging");
  if (!moved) { tap(inst, target); return; }
  const spot = snapToGrid(inst);
  inst.el.classList.add("snapping");
  inst.x = spot.x; inst.y = spot.y;
  placeInstance(inst);
  setTimeout(() => inst.el.classList.remove("snapping"), 300);
  api.hostMove(inst.key, inst.x, inst.y);
  fitView(5000);
  setInteractive(!!document.elementFromPoint(e.clientX, e.clientY)?.closest(".card"));
});

function snapToGrid(inst, others = [...instances.values()]) {
  const [w, h] = SIZES[inst.size];
  const { ox, oy, px, py } = grid;
  // +2：中、大尺寸四捨五入後可能比格子多 1px，不要因為這樣少一格
  const maxCol = Math.max(0, Math.floor((hostRect.width - w - ox + 2) / px));
  const maxRow = Math.max(0, Math.floor((hostRect.height - h - oy + 2) / py));
  // 靠近螢幕邊緣的就貼齊邊緣（舊版的格子是從右邊算的，左邊會差一截）
  const nearest = (pos, size, o, p, len, max) =>
    pos - o < p * 0.6 ? 0 : len - o - (pos + size) < p * 0.6 ? max : Math.round((pos - o) / p);
  const col0 = nearest(inst.x, w, ox, px, hostRect.width, maxCol);
  const row0 = nearest(inst.y, h, oy, py, hostRect.height, maxRow);
  const rect = (c, r) => ({ x: Math.round(ox + c * px), y: Math.round(oy + r * py), w, h });
  const overlaps = (a) => others.some((other) => {
    if (other === inst) return false;
    const [ow, oh] = SIZES[other.size];
    return a.x < other.x + ow && other.x < a.x + a.w && a.y < other.y + oh && other.y < a.y + a.h;
  });
  // 從放開的位置往外找最近的空格
  let best = null, bestD = Infinity;
  for (let c = 0; c <= maxCol; c++) for (let r = 0; r <= maxRow; r++) {
    const d = (c - col0) ** 2 + (r - row0) ** 2;
    if (d >= bestD) continue;
    const a = rect(c, r);
    if (!overlaps(a)) { best = a; bestD = d; }
  }
  if (!best) best = rect(Math.min(Math.max(col0, 0), maxCol), Math.min(Math.max(row0, 0), maxRow));
  return best;
}

// 點一下（沒有拖動）
function tap(inst, target) {
  const pane = target.closest(".pane");
  const kind = pane && [...inst.panes].find(([, p]) => p === pane)?.[0];
  if (kind) WIDGETS[kind].tap?.(pane, inst, target);
}

// 右鍵：大小、移除
document.addEventListener("contextmenu", (e) => {
  const inst = instOf(e.target);
  if (!inst) return;
  e.preventDefault();
  api.widgetMenu(inst.key);
});

/* ───────── 省電：被蓋住、鎖定螢幕時停下來 ───────── */
let mainPaused = false;
function updatePaused() {
  const p = mainPaused || document.visibilityState === "hidden";
  if (p === paused) return;
  paused = p;
  document.body.classList.toggle("paused", p);
  if (p) api.freeMemory?.();
  syncSecondTimer();
  if (!p) { refresh(...Object.keys(WIDGETS)); loadWeather(); loadHome(true); }
}
document.addEventListener("visibilitychange", updatePaused);
api.onPaused?.((p) => { mainPaused = p; updatePaused(); });
setInterval(() => api.freeMemory?.(), 30 * 60000);

/* ════════════════════ 各種小組件 ════════════════════ */
const WIDGETS = {};

/* ───────── 時鐘 ───────── */
// 錶面（白天白色、晚上深色），中、小時鐘和世界時鐘共用
const faceHTML = () => `<div class="analog">${Array.from({ length: 12 }, (_, i) => {
  const a = ((i + 1) * 30 - 90) * Math.PI / 180;
  return `<span class="num" style="left:${50 + 36 * Math.cos(a)}%;top:${50 + 36 * Math.sin(a)}%">${i + 1}</span>`;
}).join("")}<i class="hand h"></i><i class="hand m"></i><i class="hand s"></i><i class="pin"></i></div>`;
function setHands(face, h, m, s) {
  const [hh, mm, ss] = face.__hands ||= [".hand.h", ".hand.m", ".hand.s"].map((q) => face.querySelector(q));
  hh.style.transform = `rotate(${(h % 12) * 30 + m * 0.5}deg)`;
  mm.style.transform = `rotate(${m * 6 + s * 0.1}deg)`;
  ss.style.transform = `rotate(${s * 6}deg)`;
}

// 世界時鐘：某個時區現在的時、分、秒、日期（用瀏覽器內建的時區資料）
const tzFormat = new Map();
function zoned(tz, now) {
  if (!tzFormat.has(tz)) tzFormat.set(tz, new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
  }));
  const p = Object.fromEntries(tzFormat.get(tz).formatToParts(now).map((x) => [x.type, Number(x.value)]));
  return p; // { year, month, day, hour, minute, second }
}
// 「今天，+1 小時」這種說明（跟這台電腦的時間比）
function zoneNote(z, now) {
  const there = Date.UTC(z.year, z.month - 1, z.day, z.hour, z.minute);
  const here = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes());
  const diff = Math.round((there - here) / 36e5 * 2) / 2;
  const dayDiff = Math.round((Date.UTC(z.year, z.month - 1, z.day) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5);
  const day = dayDiff > 0 ? "明天" : dayDiff < 0 ? "昨天" : "今天";
  return `${day}，${diff === 0 ? "同一時間" : `${diff > 0 ? "+" : ""}${diff} 小時`}`;
}
const DEFAULT_WORLD = [
  { name: "台北", tz: "Asia/Taipei" }, { name: "東京", tz: "Asia/Tokyo" },
  { name: "倫敦", tz: "Europe/London" }, { name: "紐約", tz: "America/New_York" },
];

WIDGETS.clock = {
  mount(pane, inst) {
    if (inst.size === "l") return; // 大的是世界時鐘，render 時才建
    pane.innerHTML = `${faceHTML()}
      <div class="clock-info"><div class="digital"></div>
        <div class="clock-meta"><span class="cm-week"></span><b class="cm-day"></b></div>
        <div class="clock-date"></div><div class="lunar"></div></div>`;
  },
  render(pane, inst) {
    const now = new Date();
    if (inst.size === "l") return WIDGETS.clock.world(pane, now);
    setHands(pane.querySelector(".analog"), now.getHours(), now.getMinutes(), now.getSeconds());
    const minute = Math.floor(now.getTime() / 60000);
    if (pane.__minute === minute && pane.__offset === now.getTimezoneOffset()) return;
    pane.__minute = minute;
    pane.__offset = now.getTimezoneOffset();
    const set = (sel, text) => { const el = pane.querySelector(sel); if (el.textContent !== text) el.textContent = text; };
    set(".digital", hhmm(now));
    set(".cm-week", WEEK[now.getDay()]);
    set(".cm-day", String(now.getDate()));
    set(".clock-date", `${now.getMonth() + 1}月${now.getDate()}日 ${WEEK[now.getDay()]}`);
    const l = lunar(now);
    set(".lunar", l.day ? `農曆${l.month}${l.day}` : "");
  },
  // 大：像 iPhone 的世界時鐘，4 個城市 2×2；那個城市晚上時錶面變深色
  world(pane, now) {
    const cities = (store.worldClocks || DEFAULT_WORLD).slice(0, 4);
    const sig = cities.map((c) => c.tz + c.name).join("|");
    if (pane.__world !== sig) {
      pane.__world = sig;
      pane.__html = null;
      pane.innerHTML = `<div class="world">${cities.map((c) => `<div class="wc">${faceHTML()}<b>${esc(c.name)}</b><small></small></div>`).join("")}</div>`;
    }
    pane.querySelectorAll(".wc").forEach((cell, i) => {
      const minute = Math.floor(now.getTime() / 60000);
      if (cell.__minute === minute && cell.__offset === now.getTimezoneOffset()) {
        setHands(cell.__face, cell.__zone.hour, cell.__zone.minute, now.getSeconds());
        return;
      }
      const z = cell.__zone = zoned(cities[i].tz, now);
      cell.__face = cell.querySelector(".analog");
      cell.__minute = minute;
      cell.__offset = now.getTimezoneOffset();
      setHands(cell.__face, z.hour, z.minute, z.second);
      cell.classList.toggle("night", z.hour < 6 || z.hour >= 18);
      const note = zoneNote(z, now);
      const small = cell.querySelector("small");
      if (small.textContent !== note) small.textContent = note;
    });
  },
};
// 秒針和播放進度共用一個計時器；沒有需要每秒更新的內容就停掉。
function hasPane(kind) {
  for (const inst of instances.values()) if (inst.panes.has(kind)) return true;
  return false;
}
let secondTimer = null;
function syncSecondTimer() {
  const needed = !paused && (hasPane("clock") || (store.media?.playing && hasPane("music")));
  if (needed && secondTimer === null) secondTimer = setInterval(tick, 1000);
  if (!needed && secondTimer !== null) {
    clearInterval(secondTimer);
    secondTimer = null;
  }
}
function tick() {
  if (paused) return;
  const m = store.media;
  for (const inst of instances.values()) {
    const clock = inst.panes.get("clock");
    if (clock) renderPane("clock", clock, inst);
    const music = inst.panes.get("music");
    if (music && m?.playing) muProgress(music, m);
  }
}

/* ───────── 天氣 ───────── */
function weatherLook(code) {
  if (code === 0) return ["晴天", "sunny", "#ffd60a"];
  if (code <= 2) return ["晴時多雲", "partly_cloudy", "#fff"];
  if (code === 3) return ["陰天", "cloud", "#fff"];
  if (code <= 48) return ["起霧", "foggy", "#fff"];
  if (code <= 67 || (code >= 80 && code <= 82)) return ["下雨", "rainy", "#64d2ff"];
  if (code <= 77 || code === 85 || code === 86) return ["下雪", "snowy", "#fff"];
  return ["雷雨", "storm", "#ffd60a"];
}
// 「晚上7時」這種說法（跟 iPhone 一樣）
function hourLabel(h) {
  const part = h < 6 ? "凌晨" : h < 12 ? "上午" : h === 12 ? "中午" : h < 18 ? "下午" : "晚上";
  return `${part}${h % 12 || 12}時`;
}
// 天氣背景：像 Apple 天氣一樣，依天氣、白天晚上、日出日落換天空的顏色
function skyClass(code, isDay, data) {
  const night = isDay === 0;
  // 日出、日落前後 40 分鐘：藍色漸漸轉成粉紫（晴天、少雲時）
  const now = Date.now();
  const edges = [data?.daily?.sunrise?.[0], data?.daily?.sunset?.[0]].filter(Boolean).map((t) => new Date(t).getTime());
  if (code <= 2 && edges.some((t) => Math.abs(now - t) <= 40 * 60 * 1000)) return "sky-sunset";
  if (code <= 2) return night ? (code <= 1 ? "sky-clear-night" : "sky-cloud-night") : code <= 1 ? "sky-clear" : "sky-clear";
  if (code === 3) return night ? "sky-overcast-night" : "sky-cloud";
  if (code <= 48) return night ? "sky-overcast-night" : "sky-cloud";
  if (code <= 67 || (code >= 80 && code <= 82)) return night ? "sky-rain-night" : "sky-rain";
  if (code <= 77 || code === 85 || code === 86) return "sky-snow";
  return "sky-storm";
}
const wIcon = (code, night = false) => wxIcon(wxKind(code), night);

let weatherAt = 0;
async function loadWeather(force = false) {
  const needed = hasPane("weather");
  if (!needed || paused || (!force && Date.now() - weatherAt < 20 * 60 * 1000)) return;
  weatherAt = Date.now();
  const { city } = await api.getState();
  store.city = city;
  try {
    // 選了中央氣象署就先用氣象署；抓不到（沒網路、授權碼錯、不在臺灣）就改用 Open-Meteo
    const cwa = await api.weatherCwa?.().catch(() => null);
    if (cwa && !cwa.error) {
      await fillRain(cwa, city);
      store.weather = cwa;
      store.weatherError = false;
      refresh("weather");
      return;
    }
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lon}` +
      "&current=temperature_2m,weather_code,is_day&hourly=temperature_2m,weather_code,is_day" +
      "&daily=temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max,sunrise,sunset&timezone=auto&forecast_days=6";
    store.weather = await (await fetch(url)).json();
    store.weatherError = false;
  } catch {
    store.weatherError = true;
    weatherAt = Date.now() - 18 * 60 * 1000; // 沒網路：2 分鐘後再試
  }
  refresh("weather");
}
// 氣象署一週預報後面幾天常常沒給降雨機率（只給「-」），缺的那幾天拿 Open-Meteo 的補上
async function fillRain(data, city) {
  const pop = data.daily?.precipitation_probability_max;
  if (!pop || data.daily.time.every((_, i) => pop[i] != null)) return;
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lon}` +
      "&daily=precipitation_probability_max&timezone=auto&forecast_days=8";
    const om = (await (await fetch(url)).json()).daily;
    data.daily.time.forEach((t, i) => {
      if (pop[i] != null) return;
      const j = om?.time?.indexOf(t) ?? -1;
      if (j >= 0 && om.precipitation_probability_max[j] != null) pop[i] = om.precipitation_probability_max[j];
    });
  } catch { /* 補不到就算了 */ }
}
// 使用原有的分鐘計時器更新跨整點的欄位，不增加天氣請求。
let weatherHour = -1;
setInterval(() => {
  if (paused || !hasPane("weather")) return;
  if (store.weather && weatherHour !== Math.floor(Date.now() / 3600000)) refresh("weather");
  loadWeather();
}, 60 * 1000);
api.onWeatherRefresh?.(() => loadWeather(true));

WIDGETS.weather = {
  render(pane, inst) {
    const city = store.city, data = store.weather;
    if (!data) {
      setHTML(pane, `<div class="wt"><div class="wt-city">${esc(city?.name || "天氣")}</div>
        <div class="wt-desc" style="margin-top:auto;text-align:left">${store.weatherError ? "沒有網路" : "讀取中…"}</div></div>`);
      loadWeather();
      return;
    }
    const now = Date.now();
    weatherHour = Math.floor(now / 3600000);
    const cur = data.current;
    let [desc] = weatherLook(cur.weather_code);
    if (cur.is_day === 0 && cur.weather_code === 0) desc = "晴朗";
    const bigIcon = wIcon(cur.weather_code, cur.is_day === 0);
    if (cur.desc) desc = esc(cur.desc); // 氣象署的說法（例如「多雲時晴」）
    pane.className = `pane weather ${skyClass(cur.weather_code, data.current.is_day, data)}`;
    const range = `最高 ${Math.round(data.daily.temperature_2m_max[0])}° 最低 ${Math.round(data.daily.temperature_2m_min[0])}°`;
    if (inst.size === "s") {
      setHTML(pane, `<div class="wt">
        <div class="wt-city">${esc(data.place || city.name)}</div>
        <div class="wt-temp">${Math.round(cur.temperature_2m)}<span class="degree">°</span></div>
        <span class="wt-icon">${bigIcon}</span>
        <div class="wt-desc"><span>${desc}</span><small>${range}</small></div></div>`);
      return;
    }
    const hours = forecastHours(data, now).map(({ time, temperature, code, night }) =>
      `<div class="wt-hour"><small>${time == null ? "現在" : hourLabel(time.getHours())}</small>
        ${Number.isFinite(code) ? wIcon(code, night) : '<svg aria-hidden="true"></svg>'}<span>${Number.isFinite(temperature) ? Math.round(temperature) + "°" : "–"}</span></div>`
    ).join("");
    let days = "";
    if (inst.size === "l") {
      const { dates, pos, gradient, wide } = forecastScale(data.daily);
      days = `<div class="wt-days${wide ? " wide" : ""}" style="--forecast:${gradient}">${dates.map((t, i) => {
        const a = data.daily.temperature_2m_min[i], b = data.daily.temperature_2m_max[i];
        const valid = Number.isFinite(a) && Number.isFinite(b) && b >= a;
        const width = valid ? Math.max(pos(b) - pos(a), 4) : 0;
        const left = valid ? Math.max(0, Math.min(100 - width, (pos(a) + pos(b) - width) / 2)) : 0;
        const dot = i === 0 && valid && Number.isFinite(cur.temperature_2m)
          ? `<b class="wt-now" style="left:${Math.min(100, Math.max(0, pos(cur.temperature_2m)))}%"></b>` : "";
        const rain = data.daily.precipitation_probability_max?.[i];
        // 跟 iPhone 一樣 30% 以上才標；圖示是下雨的話 10% 以上也標，免得有雨傘沒數字
        const wet = ["rainy", "storm"].includes(weatherLook(data.daily.weather_code[i])[1]);
        const rainTag = rain != null && (rain >= 30 || (wet && rain >= 10)) ? `<small class="wt-rain">${rain}%</small>` : "";
        const night = i === 0 && cur.is_day === 0;
        return `<div class="wt-day"><span>${i === 0 ? "今天" : "週" + WEEK_SHORT[new Date(typeof t === "string" && t.length === 10 ? t + "T12:00:00" : t).getDay()]}</span>
          <span class="wt-dicon">${wIcon(data.daily.weather_code[i], night)}${rainTag}</span><span class="lo">${valid ? Math.round(a) + "°" : "–"}</span>
          <span class="wt-bar"><i style="clip-path:inset(0 ${100 - left - width}% 0 ${left}% round 3px)"></i>${dot}</span><span class="hi">${valid ? Math.round(b) + "°" : "–"}</span></div>`;
      }).join("")}</div>`;
    }
    setHTML(pane, `<div class="wt">
      <div class="wt-top">
        <div><div class="wt-city">${esc(data.place || city.name)}</div><div class="wt-temp">${Math.round(cur.temperature_2m)}<span class="degree">°</span></div></div>
        <div class="wt-desc right"><span class="wt-icon">${bigIcon}</span><span>${desc}</span><small>${range}</small></div>
      </div>
      <div class="wt-hours">${hours}</div>${days}</div>`);
  },
};

/* ───────── 空氣品質（美國 AQI，資料來自 Open-Meteo，免註冊） ───────── */
// 等級、顏色、健康說明（跟 iPhone 天氣的空氣品質一樣用美國 AQI）
const AQI_LEVELS = [
  [50, "良好", "#34c759", "空氣品質令人滿意，空氣污染幾乎不會造成風險。"],
  [100, "普通", "#ffcc00", "空氣品質尚可，但污染程度可能會對極少數人的健康造成輕度影響。對臭氧或懸浮微粒特別敏感的人可能會出現呼吸道症狀。"],
  [150, "對敏感族群不健康", "#ff9500", "敏感族群（孩童、長者、有呼吸道疾病的人）可能會受到健康影響，一般大眾比較不容易受影響。"],
  [200, "不健康", "#ff3b30", "每個人都可能開始出現健康影響，敏感族群可能比較嚴重。建議減少戶外活動。"],
  [300, "非常不健康", "#af52de", "健康警報：每個人都可能出現比較嚴重的健康影響。"],
  [Infinity, "危害", "#8e1b3a", "緊急健康警告：所有人都比較容易受到影響，請避免戶外活動。"],
];
const aqiLevel = (v) => AQI_LEVELS.find(([max]) => v <= max);
const AQI_POLLUTANTS = [
  ["pm2_5", "PM2.5", "2.5µm 以下的微粒"], ["pm10", "PM10", "10µm 以下的微粒"],
  ["ozone", "O₃", "臭氧"], ["nitrogen_dioxide", "NO₂", "二氧化氮"],
];
// 色條上的位置（0～500）
const aqiPos = (v) => Math.min(100, Math.max(0, (v / 500) * 100));

let aqiAt = 0;
async function loadAqi(force = false) {
  const needed = hasPane("aqi");
  if (!needed || paused || (!force && Date.now() - aqiAt < 30 * 60 * 1000)) return;
  aqiAt = Date.now();
  const city = store.city || (await api.getState()).city;
  store.city = city;
  try {
    const url = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${city.lat}&longitude=${city.lon}` +
      "&current=us_aqi,us_aqi_pm2_5,us_aqi_pm10,us_aqi_ozone,us_aqi_nitrogen_dioxide,pm2_5,pm10,ozone,nitrogen_dioxide" +
      "&hourly=us_aqi&past_days=1&forecast_days=1&timezone=auto";
    store.aqi = await (await fetch(url)).json();
    store.aqiError = false;
  } catch {
    store.aqiError = true;
    aqiAt = Date.now() - 28 * 60 * 1000; // 沒網路：2 分鐘後再試
  }
  refresh("aqi");
}
setInterval(() => loadAqi(), 60 * 1000);
api.onWeatherRefresh?.(() => loadAqi(true));

WIDGETS.aqi = {
  render(pane, inst) {
    const d = store.aqi, cur = d?.current;
    const head = `<div class="aq-head">${AQI_DOTS}<span>空氣品質</span></div>`;
    if (!cur || cur.us_aqi == null) {
      setHTML(pane, `<div class="aq">${head}<div class="aq-desc" style="margin-top:auto">${store.aqiError ? "沒有網路" : "讀取中…"}</div></div>`);
      loadAqi();
      return;
    }
    const v = Math.round(cur.us_aqi);
    const [, name, color, health] = aqiLevel(v);
    const bar = `<div class="aq-bar"><b style="left:${aqiPos(v)}%"></b></div>`;
    // 跟昨天這個時候比
    let compare = "";
    const times = d.hourly?.time || [];
    const idx = times.findIndex((t) => new Date(t) > new Date()) - 1;
    const y = idx >= 24 ? d.hourly.us_aqi[idx - 24] : null;
    if (y != null) compare = Math.abs(v - y) <= 10 ? "，與昨天此時相近" : v < y ? "，比昨天此時好" : "，比昨天此時差";
    // 主要污染物：子指標最高的那個
    const main = AQI_POLLUTANTS.map(([k, label, full]) => [cur["us_aqi_" + k] ?? -1, label, full, k]).sort((a, b) => b[0] - a[0])[0];
    if (inst.size === "s") {
      setHTML(pane, `<div class="aq">${head}<div class="aq-num">${v}</div><div class="aq-name" style="--aq-color:${color}">${name}</div>${bar}</div>`);
      return;
    }
    const sentence = `<div class="aq-desc">空氣品質指標為 ${v}${compare}。</div>`;
    if (inst.size === "m") {
      setHTML(pane, `<div class="aq">${head}<div class="aq-row"><span class="aq-num">${v}</span><span class="aq-name" style="--aq-color:${color}">${name}</span></div>${sentence}${bar}</div>`);
      return;
    }
    const list = AQI_POLLUTANTS.map(([k, label]) => cur[k] == null ? "" :
      `<div class="aq-pol ${k === main[3] ? "main" : ""}"><span>${label}</span><b>${Math.round(cur[k])}</b><small>µg/m³</small></div>`).join("");
    setHTML(pane, `<div class="aq">${head}<div class="aq-row"><span class="aq-num">${v}</span><span class="aq-name" style="--aq-color:${color}">${name}</span></div>
      ${sentence}${bar}
      <div class="aq-health">${health}</div>
      <div class="aq-sub">主要污染物：${main[1]}（${main[2]}）</div>
      <div class="aq-pols">${list}</div></div>`);
  },
};
// 跟 iPhone 一樣的小點點圖示
const AQI_DOTS = `<svg class="aq-dots" viewBox="0 0 16 16" aria-hidden="true">${[[8, 2], [4.5, 4], [11.5, 4], [2.5, 8], [8, 6], [13.5, 8], [5.5, 8], [10.5, 8], [8, 10], [4.5, 12], [11.5, 12], [8, 14]]
  .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.1"/>`).join("")}</svg>`;

/* ───────── 公車到站（臺北市公車動態網，主程式抓） ───────── */
let busAt = 0, busBusy = false;
async function loadBus(force = false) {
  const needed = hasPane("bus");
  if (!needed || paused || busBusy || (!force && Date.now() - busAt < 30 * 1000)) return;
  busBusy = true; busAt = Date.now();
  try {
    const r = await api.busGet?.(store.busStop || "");
    if (r && !r.error) { store.bus = r; store.busError = ""; }
    else store.busError = r?.error || "讀不到公車資料";
  } catch { store.busError = "讀不到公車資料"; }
  busBusy = false;
  refresh("bus");
}
setInterval(() => loadBus(), 10 * 1000);

// 右邊的到站時間：大數字＋小單位（像日曆、天氣的數字）
function busEta(r) {
  const m = /^(\d+) 分$/.exec(r.text);
  if (m) return `<span class="bs-min"><b>${m[1]}</b><small>分</small></span>`;
  const dep = /^(\d+:\d+) 發車$/.exec(r.text); // 還沒發車：顯示排定的發車時間
  if (dep) return `<span class="bs-min"><b class="t">${dep[1]}</b><small>發車</small></span>`;
  return `<span class="bs-min word ${r.soon ? "soon" : ""}">${esc(r.text)}</span>`;
}
// 車號的顏色：只有台北的顏色路線（棕、紅、綠、藍、橘）用它自己的顏色，一般數字路線用黑字
const BUS_LINE_COLORS = [[/^棕/, "#8a5a2b"], [/^紅/, "#d70015"], [/^綠/, "#1e8e3e"], [/^藍/, "#0a6fd6"], [/^橘/, "#c2410c"]];
const busColor = (r) => BUS_LINE_COLORS.find(([re]) => re.test(r.name))?.[1] || "var(--ink)";
WIDGETS.bus = {
  render(pane, inst) {
    const d = store.bus;
    const head = (name) => `<div class="bs-head"><b>${esc(name)}</b><small>${icon("bus", "bs-ic")}公車</small></div>`;
    if (!d) {
      setHTML(pane, `<div class="bs">${head("公車")}<div class="bs-msg">${store.busError ? esc(store.busError) : "讀取中…"}</div></div>`);
      loadBus();
      return;
    }
    const n = inst.size === "l" ? 5 : 3;
    const rows = d.rows.slice(0, n).map((r) => `<div class="bs-ev" style="--c:${busColor(r)}">
      <span class="bs-txt"><b>${esc(r.name)}</b><small>往${esc(r.to)}</small></span>${busEta(r)}</div>`).join("");
    // 抓不到新資料超過 2 分鐘：標出來，免得看舊的分鐘數
    const stale = store.busError && Date.now() - d.at > 2 * 60 * 1000 ? `<div class="bs-stale">${esc(store.busError)}</div>` : "";
    setHTML(pane, `<div class="bs">${head(d.name)}<div class="bs-rows">${rows}</div>${stale}</div>`);
  },
};

/* ───────── 電量 ───────── */
// 藍牙只會回報電量，不會說有沒有在充電；電量從最低點往上升 2% 以上才當作在充電
// （藍牙回報常在 91↔92 之間跳，升 1% 不算；下降或 15 分鐘沒再升就取消）
const battTrend = new Map(); // id -> { level, low, chargingUntil }
function chargingGuess(id, level) {
  if (level == null) return false;
  const now = Date.now();
  const t = battTrend.get(id);
  if (!t) { battTrend.set(id, { level, low: level, chargingUntil: 0 }); return false; }
  if (level < t.level) { t.chargingUntil = 0; t.low = level; }
  else if (level > t.level && level - t.low >= 2) t.chargingUntil = now + 15 * 60 * 1000;
  t.level = level;
  return now < t.chargingUntil || level === 100 && t.chargingUntil > 0;
}
function batteryList() {
  const list = [];
  if (store.pc) list.push({ id: "pc", name: "這台電腦", type: "laptop", battery: Math.round(store.pc.level * 100), charging: store.pc.charging });
  for (const d of store.devices.filter((d) => d.connected)) {
    // iPhone 捷徑有傳充電狀態就用那個（即時），不然用「電量有沒有變多」來猜
    const guess = !String(d.id).startsWith("USB-INZONEBUDS") && chargingGuess(d.id, d.battery);
    const charging = typeof d.charging === "boolean" ? d.charging : guess;
    list.push({ id: d.id, name: d.name, type: deviceType(d.name, d.cod), battery: d.battery, charging, left: d.left, right: d.right, reportedAt: d.reportedAt, since: d.since });
  }
  // 最近連上或使用的在最前面（筆電自己固定第一）；還沒有紀錄的照以前排的順序，再來電量低的在前面
  const order = store.batteryPrefs.order || [];
  const rank = (it) => { const i = order.indexOf(it.id); return i < 0 ? 1e6 + (it.battery ?? 101) : i; };
  const since = (it) => (it.id === "pc" ? Number.MAX_SAFE_INTEGER : it.since || 0);
  return list.filter((it) => !store.batteryPrefs.hidden?.[it.id] && !store.batteryPrefs.removed?.[it.id]).sort((a, b) => since(b) - since(a) || rank(a) - rank(b));
}
// 電量圓環（照 Mac「電池」小工具）：SVG 畫，圓頭；open＝下面開一個缺口、百分比放在缺口裡
const BOLT_PATH = "M7.2 0 0 10.2h4.6L3.6 18 12 7.2H7.1z";
const RING_BOLT_PATH = "M6.97 -5.58C7.24 -6.07 6.51 -6.42 6.21 -6.01L1.17 .36Q.55 1.23 1.6 1.23H4.28L2.63 5.64C2.45 6.13 3.03 6.45 3.4 5.97L8.72 -.46Q9.3 -1.3 8.25 -1.3H5.36Z";
let battMaskId = 0;
function battRing(it, { size = 58, sw = 5.5, open = false, pct = false, ic = 0.42, ios = false, maskId } = {}) {
  const r = (size - sw) / 2, C = 2 * Math.PI * r, c = size / 2;
  const bw = size * 0.2, bh = size * 0.28;    // 閃電大小
  let rot = open ? 135 : -90;                 // 從左下（開口）或正上方開始順時針
  let L = open ? C * 0.75 : C;                // 開口圓弧：270°，缺口 90° 在正下方
  let cutout = "", ringBolt = "";
  if (it.charging && ios) {
    // 四格全圓沿著閃電輪廓挖空，保留電量弧原本的起點和長度。
    const shape = `<path transform="translate(${c - 5} ${sw / 2})" d="${RING_BOLT_PATH}"`;
    cutout = `${shape} fill="black" stroke="black" stroke-width="2.4" stroke-linejoin="round"/>`;
    ringBolt = `${shape} fill="${it.battery >= 100 ? "var(--green)" : "white"}"/>`;
  } else if (it.charging && !open) {
    // 中型全圓保留上方缺口
    const gap = bw + sw + 3;
    rot += (gap / C) * 180;
    L = C - gap;
  } else if (it.charging) {
    // 開口圓弧的正上方在弧線中間，用遮罩挖一塊給閃電
    cutout = `<rect x="${(c - bw / 2 - 2.5).toFixed(1)}" y="-4" width="${(bw + 5).toFixed(1)}" height="${(bh + 8).toFixed(1)}" rx="2" fill="black"/>`;
  }
  const p = it.battery ?? 0;
  const color = it.battery == null ? "var(--batt-unknown)" : it.battery <= 20 && !it.charging ? "var(--red)" : "var(--green)";
  const arc = (len, stroke, cls = "") => `<circle class="${cls}" cx="${c}" cy="${c}" r="${r.toFixed(2)}" fill="none" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-dasharray="${len.toFixed(2)} ${C.toFixed(2)}" transform="rotate(${rot.toFixed(2)} ${c} ${c})"/>`;
  const fill = it.battery == null ? "" : arc(Math.max(0.01, (L * p) / 100), color, "fill");
  const label = pct ? `<span class="bpct" style="font-size:${size > 100 ? 20 : 11.5}px">${it.battery != null ? it.battery + "%" : "—"}</span>` : "";
  const bolt = it.charging && !ringBolt ? `<svg class="bbolt${p >= 100 ? " full" : ""}" viewBox="-1 -1 14 20" style="width:${bw.toFixed(1)}px;height:${bh.toFixed(1)}px;top:${(sw / 2).toFixed(1)}px"><path d="${BOLT_PATH}"/></svg>` : "";
  const g = cutout
    ? `<defs><mask id="${maskId}"><rect width="100%" height="100%" fill="white"/>${cutout}</mask></defs><g mask="url(#${maskId})">`
    : "<g>";
  return `<div class="bring${open ? " open" : ""}" style="--s:${size}px;--ic:${(size * ic).toFixed(1)}px"><svg class="bsvg" width="${size}" height="${size}">${g}${arc(L, "var(--batt-track)")}${fill}</g>${ringBolt}</svg>${deviceIcon(it.type)}${bolt}${label}</div>`;
}
// 橫的小電池（大尺寸清單用）
const battGlyph = (it) => it.battery == null ? "" :
  `<span class="bglyph ${it.charging ? "charging" : it.battery <= 20 ? "low" : ""}"><i style="width:${Math.max(6, it.battery)}%"></i>${it.charging ? `<svg viewBox="-1 -1 14 20"><path d="${BOLT_PATH}"/></svg>` : ""}</span>`;

// 版型：大＝清單 8 台；中＝4 台以內全圓環（% 在下面），超過就 8 台開口圓弧；
// 小＝看管理程式選的樣式：開口圓弧 4 台／iOS 全圓 4 台（預設）／只放 1 台
function battLayout(inst, count) {
  if (inst.size === "l") return { kind: "list", per: 8 };
  if (inst.size === "m") return count <= 4 ? { kind: "rings", per: 4 } : { kind: "arcs8", per: 8 };
  const style = store.batteryPrefs.small || "ios";
  if (style === "one") return { kind: "one", per: 1 };
  return { kind: style === "ios" ? "ios" : "arcs4", per: 4 };
}

WIDGETS.battery = {
  render(pane, inst) {
    const list = batteryList();
    if (list.length === 0) {
      setHTML(pane, `<div class="setup-msg">${battRing({ type: "other", battery: null }, { size: 52, sw: 5 })}<small>沒有連線中的裝置</small></div>`);
      return;
    }
    const { kind, per } = battLayout(inst, list.length);
    const show = list.slice(0, per); // 放不下的不翻頁，等它最近被用到就會排到前面
    const tip = (it) => esc(it.name) + (it.battery != null ? ` ${it.battery}%` : "") +
      (it.left != null || it.right != null ? ` · 左耳 ${it.left == null ? "—" : it.left + "%"} · 右耳 ${it.right == null ? "—" : it.right + "%"}` : "") +
      (it.reportedAt ? ` · 捷徑上次回報 ${new Date(it.reportedAt).toLocaleString("zh-TW")}` : "");
    // 不同小工具的遮罩不能共用 ID。同一格重畫時沿用 ID，讓 setHTML 略過未變的內容。
    const maskPrefix = pane.__battMask ??= `bm${++battMaskId}-`;
    let body;
    if (kind === "list") {
      body = show.map((it) => `<div class="batt-row" title="${tip(it)}"><span class="bicon">${deviceIcon(it.type)}</span>
          <b>${esc(it.name)}</b>
          <span class="pct ${it.battery == null ? "none" : ""}">${it.battery != null ? it.battery + "%" : "已連線"}</span>${battGlyph(it)}</div>`).join("")
        + `<div class="batt-row empty"></div>`.repeat(Math.max(0, per - show.length));
    } else if (kind === "rings") {
      body = show.map((it) => `<div class="batt-cell" title="${tip(it)}">${battRing(it, { size: 64, sw: 6 })}<span class="bbig">${it.battery != null ? it.battery + "%" : "—"}</span></div>`).join("");
    } else if (kind === "one") {
      const it = show[0];
      body = `<div class="batt-one" title="${tip(it)}">${battRing(it, { maskId: maskPrefix + 0, size: 118, sw: 10, open: true, pct: true, ic: 0.34 })}<b>${esc(it.name)}</b></div>`;
    } else {
      const ios = kind === "ios";
      const options = ios ? { size: 67, sw: 6.2, ic: .46, ios } : { size: 60, sw: 5.5, open: true, pct: true };
      body = show.map((it, index) => `<div class="batt-cell" title="${tip(it)}">${battRing(it, { ...options, maskId: maskPrefix + index })}</div>`).join("");
    }
    setHTML(pane, `<div class="batt b-${kind}" style="--rows:${per}">${body}</div>`);
  },
};

/* ───────── 音樂（正在播放）：像 iPhone 的 Spotify 小工具，背景是專輯封面的顏色 ───────── */
// 資料來自 Windows 的媒體工作階段（背景小幫手），Spotify 優先，不用登入
store.media = null;
// 白色圓、三條弧線是挖空的（透出後面的背景色）
const SPOTIFY_BADGE = `<svg viewBox="0 0 24 24" aria-hidden="true"><defs><mask id="mu-sp-cut"><rect width="24" height="24" fill="#fff"/>
  <path d="M5.6 8.7c4.2-1.25 9.1-.9 12.7 1.25M6.2 12.35c3.5-1 7.5-.7 10.5 1.05M6.8 15.75c2.8-.75 5.7-.55 8.1.9" fill="none" stroke="#000" stroke-width="1.9" stroke-linecap="round"/></mask></defs>
  <circle cx="12" cy="12" r="12" fill="#fff" mask="url(#mu-sp-cut)"/></svg>`;
const MU_ICON = {
  play: `<svg viewBox="0 0 24 24"><path d="M8 5.6v12.8c0 .8.9 1.3 1.6.9l10-6.4c.6-.4.6-1.3 0-1.7l-10-6.4C8.9 4.3 8 4.8 8 5.6z"/></svg>`,
  pause: `<svg viewBox="0 0 24 24"><rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/></svg>`,
  next: `<svg viewBox="0 0 24 24"><path d="M4 6.3v11.4c0 .8.9 1.2 1.5.8l8.3-5.7c.5-.4.5-1.2 0-1.6L5.5 5.5C4.9 5.1 4 5.5 4 6.3z"/><rect x="16" y="5.5" width="3" height="13" rx="1.2"/></svg>`,
  prev: `<svg viewBox="0 0 24 24"><path d="M20 6.3v11.4c0 .8-.9 1.2-1.5.8l-8.3-5.7c-.5-.4-.5-1.2 0-1.6l8.3-5.7c.6-.4 1.5 0 1.5.8z"/><rect x="5" y="5.5" width="3" height="13" rx="1.2"/></svg>`,
};
const isSpotify = (m) => /spotify/i.test(m?.app || "");
const muTime = (s) => `${Math.floor(s / 60)}:${pad(Math.floor(s % 60))}`;
// 現在播到第幾秒：helper 給的是「上次更新時的位置」，播放中就自己往前推
function muPos(m) {
  if (!m || !(m.dur > 0)) return 0;
  const ago = (Date.now() - (m.upd || 0)) / 1000;
  // 有些播放器回報的更新時間怪怪的（太久以前或在未來），那就只用它給的位置
  const p = m.playing && ago >= 0 && ago < m.dur + 30 ? m.pos + ago : m.pos;
  return Math.max(0, Math.min(m.dur, p));
}

// 專輯封面的主色 → 調暗一點當背景（白字才看得清楚），每張封面只算一次
const artColor = new Map();
function muColor(m) {
  if (!m.art) return null;
  if (artColor.has(m.art)) return artColor.get(m.art);
  artColor.set(m.art, null);
  if (artColor.size > 20) artColor.delete(artColor.keys().next().value);
  const img = new Image();
  img.onload = () => {
    const c = document.createElement("canvas");
    c.width = c.height = 24;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(img, 0, 0, 24, 24);
    const d = g.getImageData(0, 0, 24, 24).data;
    // 越鮮豔的像素權重越大，不然灰白的部分會把顏色洗掉
    let r = 0, gr = 0, b = 0, w = 0;
    for (let i = 0; i < d.length; i += 4) {
      const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
      const k = 0.15 + (mx - mn) / 255;
      r += d[i] * k; gr += d[i + 1] * k; b += d[i + 2] * k; w += k;
    }
    const [h, s, l] = rgbToHsl(r / w, gr / w, b / w);
    if (!artColor.has(m.art)) return;
    artColor.set(m.art, { h, s: Math.min(s, 0.55), l: Math.min(Math.max(l, 0.2), 0.34) });
    refresh("music");
  };
  img.src = m.art;
  return null;
}
function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

WIDGETS.music = {
  mount(pane) {
    pane.addEventListener("click", (e) => {
      const b = e.target.closest("[data-mu]");
      if (!b) return;
      const act = b.dataset.mu;
      if (act === "open") return api.mediaOpen?.();
      if (act === "uri") return api.mediaOpenUri?.(b.dataset.uri);
      api.mediaCmd?.(act);
      // 先把按鈕換過來，不用等 helper 回報（感覺比較跟手）
      if (act === "toggle" && store.media && !store.media.none) {
        const m = store.media;
        if (m.playing) m.pos = muPos(m);
        m.playing = !m.playing;
        m.upd = Date.now();
        syncSecondTimer();
        refresh("music");
      }
    });
  },
  render(pane, inst) {
    const live = store.media && !store.media.none && store.media.title ? store.media : null;
    const favs = store.spot?.items?.length ? store.spot.items : null;
    // 上面那塊：正在播放的；沒有的話用 Spotify 上一首聽的（跟 iPhone 一樣）
    const last = !live && store.spot?.last?.title ? { ...store.spot.last, playing: false, dur: 0, app: "spotify" } : null;
    const m = live || last;
    if (!m && favs && inst.size !== "l") return WIDGETS.music.favs(pane, inst);
    if (!m && !favs) {
      pane.classList.remove("mu-fav");
      pane.style.removeProperty("--mu-bg");
      pane.classList.add("mu-empty");
      setHTML(pane, `<div class="mu mu-idle"><span class="mu-note">${icon("music")}</span>
        <b>沒有在播放音樂</b>${inst.size === "s" ? "" : `<small>${store.spot?.loggedIn ? "在 Spotify 播一首歌，這裡就會顯示" : "到設定登入 Spotify，沒播放時會顯示你常聽的"}</small>`}
        <button class="mu-open" data-mu="open">打開 Spotify</button></div>`);
      return;
    }
    pane.classList.remove("mu-empty", "mu-fav");
    const col = muColor({ art: m?.art || favs?.[0]?.img });
    if (col) pane.style.setProperty("--mu-bg", `hsl(${col.h.toFixed(0)} ${(col.s * 100).toFixed(0)}% ${(col.l * 100).toFixed(0)}%)`);
    else pane.style.removeProperty("--mu-bg");
    const badge = !m || isSpotify(m) ? `<span class="mu-badge" data-mu="open" title="打開 Spotify">${SPOTIFY_BADGE}</span>` : "";
    // 播放鍵：有播放器就播放／暫停；只有「上一首聽的」就在 Spotify 打開那首
    const play = (cls = "") => !m ? "" : live
      ? `<button class="mu-play ${cls}" data-mu="toggle" title="${m.playing ? "暫停" : "播放"}">${m.playing ? MU_ICON.pause : MU_ICON.play}</button>`
      : `<button class="mu-play ${cls}" data-mu="uri" data-uri="${esc(m.uri)}" title="在 Spotify 播放">${MU_ICON.play}</button>`;
    const art = !m ? "" : m.art ? `<img class="mu-art" src="${m.art}" alt="" data-mu="open">` : `<span class="mu-art mu-noart" data-mu="open">${icon("music")}</span>`;
    const text = !m ? `<div class="mu-text"><b>最近常聽</b></div>` : `<div class="mu-text"><b>${esc(m.title)}</b><small>${esc(m.artist || m.album || "")}</small>${m.remote && m.device && inst.size !== "s" ? `<small class="mu-dev">在「${esc(m.device)}」播放</small>` : ""}</div>`;
    const tiles = (n) => `<div class="mu-grid">${favs.slice(0, n).map((x) =>
      `<button class="mu-tile ${x.type}" data-mu="uri" data-uri="${esc(x.uri)}" title="${esc(x.name)}${x.sub ? "－" + esc(x.sub) : ""}"><img src="${x.img}" alt=""></button>`).join("")}</div>`;
    let html;
    if (inst.size === "s") {
      html = `<div class="mu mu-s">${art}${badge}<div class="mu-foot">${text}${play("sm")}</div></div>`;
    } else if (favs) {
      // 有登入 Spotify：像 iPhone，上面是歌、中間一條進度線、下面是常聽的
      const line = `<div class="mu-line"><i class="mu-bar-i"></i></div>`;
      html = inst.size === "m"
        ? `<div class="mu mu-combo mu-cm"><div class="mu-top">${art}${text}${play()}${badge}</div>${line}${tiles(4)}</div>`
        : `<div class="mu mu-combo mu-cl"><div class="mu-top">${art}${text}${play()}${badge}</div>${line}${tiles(8)}</div>`;
    } else {
      // 沒登入：只有正在播放，留上一首／下一首和時間
      const bar = m.dur > 0 ? `<div class="mu-prog"><div class="mu-bar"><i class="mu-bar-i"></i></div><div class="mu-time"><span class="mu-t0"></span><span class="mu-t1"></span></div></div>` : "";
      const ctl = `<div class="mu-ctl">
        <button class="mu-skip" data-mu="prev" title="上一首" ${m.canPrev === false ? "disabled" : ""}>${MU_ICON.prev}</button>
        ${play()}
        <button class="mu-skip" data-mu="next" title="下一首" ${m.canNext === false ? "disabled" : ""}>${MU_ICON.next}</button></div>`;
      html = inst.size === "m"
        ? `<div class="mu mu-m">${art}<div class="mu-side">${text}${bar}${ctl}</div>${badge}</div>`
        : `<div class="mu mu-l">${badge}${art}<div class="mu-side">${text}${bar}${ctl}</div></div>`;
    }
    setHTML(pane, html);
    if (live) muProgress(pane, m);
  },
};

// 沒在播放：最近一個月常聽的歌、播放清單、歌手（歌和清單是方的、歌手是圓的，像 iPhone 的 Spotify 小工具）
WIDGETS.music.favs = (pane, inst) => {
  const items = store.spot.items;
  const n = { s: 4, m: 4, l: 12 }[inst.size];
  const shown = items.slice(0, n);
  pane.classList.remove("mu-empty");
  pane.classList.add("mu-fav");
  // 背景用第一張封面的顏色
  const col = muColor({ art: shown[0].img });
  if (col) pane.style.setProperty("--mu-bg", `hsl(${col.h.toFixed(0)} ${(col.s * 100).toFixed(0)}% ${(col.l * 100).toFixed(0)}%)`);
  else pane.style.removeProperty("--mu-bg");
  const head = inst.size === "s" ? "" : `<div class="mu-fhead"><b>最近常聽</b><span class="mu-badge" data-mu="open" title="打開 Spotify">${SPOTIFY_BADGE}</span></div>`;
  setHTML(pane, `<div class="mu mu-favs mu-f${inst.size}">${head}<div class="mu-grid">${shown.map((x) =>
    `<button class="mu-tile ${x.type}" data-mu="uri" data-uri="${esc(x.uri)}" title="${esc(x.name)}${x.sub ? "－" + esc(x.sub) : ""}"><img src="${x.img}" alt=""></button>`).join("")}</div></div>`);
};

// 只更新進度條和時間（每秒一次，不重畫整個小組件）
function muProgress(pane, m) {
  const bar = pane.querySelector(".mu-bar-i");
  if (!bar || !(m.dur > 0)) return;
  const p = muPos(m);
  bar.style.width = `${(p / m.dur * 100).toFixed(2)}%`;
  const t0 = muTime(p), t1 = "-" + muTime(Math.max(0, m.dur - p));
  const a = pane.querySelector(".mu-t0"), b = pane.querySelector(".mu-t1");
  if (a && a.textContent !== t0) a.textContent = t0;
  if (b && b.textContent !== t1) b.textContent = t1;
}
store.spot = null;
async function loadSpotFav(force = false) {
  if (!hasPane("music")) return;
  const before = store.spot;
  try {
    const d = await api.spotifyFav?.(force);
    if (hasPane("music") && store.spot === before) store.spot = d;
  } catch {}
  refresh("music");
}
setInterval(() => { if (!paused) loadSpotFav(); }, 30 * 60000); // 主程式那邊 30 分鐘才真的重抓一次

async function loadMedia() {
  if (!hasPane("music")) return;
  const before = store.media;
  try {
    const m = await api.mediaGet?.();
    if (hasPane("music") && store.media === before) store.media = m;
  } catch {}
  syncSecondTimer();
  refresh("music");
}

/* ───────── 家庭（Philips Hue）：像 iPhone「家庭」小工具，一格一個房間或燈，點一下開關 ───────── */
store.home = null;
let homeAt = 0, homeBusy = false, homeAgain = false;
const pendingPower = new Map();
async function loadHome(force = false) {
  const needed = hasPane("home");
  if (!needed || paused || (!force && Date.now() - homeAt < 8000)) return;
  // 一次只讀一個：冷氣這類設備要讀好幾秒，同時讀兩次的話，比較慢回來的「舊結果」會蓋掉新的
  // （按了冷氣、手機改了，畫面卻跳回原本的樣子）。讀的中間又有變動，就等這次讀完再讀一次
  if (homeBusy) { homeAgain = true; return; }
  homeBusy = true;
  homeAt = Date.now();
  try {
    const next = await api.homeGet(force); // 定時讀的那次，Hue 沒變動就直接用上次的
    // 讀取期間收到的手機開關回報比這次快照新，不讓舊資料把方塊切回去。
    const items = next.items?.map(it => it.kind === "ac" ? { ...it, ...pendingPower.get(it.id) } : it);
    store.home = { ...next, items };
  } catch {
    if (!store.home?.items) store.home = { error: "讀取失敗" };
  } finally {
    pendingPower.clear();
    homeBusy = false;
    if (homeAgain) { homeAgain = false; setTimeout(() => loadHome(true), 400); } // 隔一下再讀，動態場景一直換色時才不會一直問 Bridge
  }
  renderHomeState();
}
function renderHomeState() {
  // 正在長按調亮度時不要重畫（手指下的方塊會不見）；控制面板開著時照樣更新，面板也一起同步
  if (!homeAdjusting || homePanel) refresh("home");
  const fresh = homePanel && store.home?.items?.find((x) => x.id === homePanel.id);
  if (fresh) homePanel.sync(fresh);
}
let homeAdjusting = false;
// 每種方塊可以調什麼：燈＝亮度、冷氣＝溫度、電扇＝風速
const HOME_ADJUST = {
  light: { min: 1, max: 100, step: 5, get: (it) => (it.on ? it.bri ?? 100 : 1), clamp: (v) => Math.round(Math.min(100, Math.max(1, v))), label: (v) => `${v}%`, send: (v) => ({ bri: v }), apply: (it, v) => { it.on = true; it.bri = v; } },
  ac: { min: 16, max: 30, step: 1, get: (it) => it.setpoint ?? 25, clamp: (v) => Math.round(Math.min(30, Math.max(16, v))), label: (v) => `設定 ${v}°`, send: (v) => ({ setpoint: v }), apply: (it, v) => { it.setpoint = v; } },
  fan: { min: 0, max: 100, step: 10, get: (it) => it.pct ?? 0, clamp: (v) => Math.round(Math.min(100, Math.max(0, v)) / 10) * 10, label: (v) => (v ? `風速 ${v}%` : "關閉"), send: (v) => ({ pct: v }), apply: (it, v) => { it.pct = v; it.on = v > 0; } },
};
HOME_ADJUST.room = HOME_ADJUST.light;
setInterval(() => loadHome(), 10 * 1000); // 在 Hue App 或牆上開關改了，10 秒內跟著變
api.onHomeChanged?.((report) => {
  if (report && hasPane("home")) {
    const power = { on: report.on, mode: report.mode, reachable: true };
    if (homeBusy) pendingPower.set(report.id, power);
    const ac = store.home?.items?.find((it) => it.id === report.id && it.kind === "ac");
    if (ac) {
      Object.assign(ac, power);
      if (!paused) renderHomeState();
    }
  }
  loadHome(true);
});

const HOME_TILES = { s: 4, m: 8, l: 7 }; // 跟 iPhone「家庭」一樣：小 2×2、中 4×2、大＝一排一個的清單（7 個）
function homeItems(d) {
  const p = d.prefs || {};
  const order = p.order || [];
  // 沒排過順序的：場景、房間、燈
  // 沒排過順序的：燈、房間、場景、全部關閉（跟 iPhone「家庭」一樣配件在前、場景在後）
  const rank = (it) => { const i = order.indexOf(it.id); return i < 0 ? 1e4 + ({ light: 0, room: 1000, scene: 2000, off: 3000 }[it.kind] ?? 4000) : i; };
  return (d.items || []).filter((it) => !p.hidden?.[it.id]).sort((a, b) => rank(a) - rank(b));
}
// 方塊：左上角圖示，下面兩行「房間／名稱」（照 iPhone「家庭」小工具）
function homeIcon(it) {
  const name = homeIconName(it, store.home?.prefs?.icons);
  if (name !== "bulb") return homeIconHTML(name);
  return `<svg class="hm-bulb" viewBox="0 0 20 20" aria-hidden="true">
    <path d="M3 6a5.25 5.25 0 1 1 10.5 0c0 2.3-1.5 3.5-1.5 6.3v1.1a.8.8 0 0 1-.8.8H5.3a.8.8 0 0 1-.8-.8v-1.1C4.5 9.5 3 8.3 3 6Z"/>
    <rect x="4.5" y="15.2" width="7.5" height="1.4" rx=".7"/><path d="M6 17.6h4.5a2.5 2.5 0 0 1-4.5 0Z"/>
  </svg>`;
}
// 使用者幫圖示選的顏色（場景一直有顏色，其他的開著才有）
function homeTint(it) {
  const c = homeIconColor(it, store.home?.prefs?.icons);
  return c ? ` data-tint style="--tint:${c}"` : "";
}
function homeTop(it) {
  if (it.reachable === false) return "沒有回應";
  if (it.kind === "room") return it.name;
  if (it.kind === "ac" && !it.room) {
    if (!it.on) return "關閉";
    const mode = AC_MODE_NAMES[it.mode];
    return it.mode && mode && mode !== it.name ? mode : "開啟";
  }
  if (it.kind === "fan" && it.on && it.pct) return `風速 ${it.pct}%`;
  return it.room || "";
}
const homeName = (it) => it.kind === "room" ? "燈光" : it.name;
// 大尺寸清單的第三行：亮度／冷氣目標溫度／開關（跟 iPhone 一樣）
const homeState = (it) => {
  if (it.reachable === false) return "沒有回應";
  if (it.kind === "scene") return "";
  if (!it.on) return "關閉";
  if (it.kind === "ac") return it.mode === 7 ? "送風" : it.setpoint != null ? `${AC_VERB[it.mode] || ""}${Number(it.setpoint).toFixed(1)}°` : "開啟";
  if (it.kind === "fan") return it.pct ? `${it.pct}%` : "開啟";
  return it.bri != null ? `${Math.round(it.bri)}%` : "開啟";
};

/* ───────── 家庭：長按跳出的控制面板（照 iPhone「家庭」） ─────────
   冷氣：可以拖的弧形刻度盤＋模式選單；燈：大圓角亮度條（燈的顏色）＋顏色圓點；電扇：風速條
   電腦上另外可以：滾輪、方向鍵 ↑↓（←→）調整，Esc 或點外面關閉 */
let homePanel = null;
// 「⌃⌄」選單箭頭：自己畫，上下完全對稱（用文字的話兩個符號高低、粗細不一樣，看起來歪）
const UPDOWN = `<svg class="updown" viewBox="0 0 8 12" aria-hidden="true"><path d="M1.5 4.5 4 2l2.5 2.5M1.5 7.5 4 10l2.5-2.5"/></svg>`;
// 選單只放確定能用的：冷氣、暖氣（送風在 Tapo 遙控的冷氣上按了會直接關機，自動、除濕也不保證）
// 用遙控器切到其他模式時，名字還是要顯示得出來
const AC_MODES = [[0, "關閉"], [3, "冷氣"], [4, "暖氣"]];
const AC_MODE_NAMES = { 0: "關閉", 3: "冷氣", 4: "暖氣", 1: "自動", 7: "送風", 8: "除濕" };
const AC_VERB = { 3: "降溫到", 4: "加溫到", 1: "自動", 7: "送風", 8: "除濕" };
// 送風只吹風、不控溫（遙控器在送風時也不能調溫度）：方塊不顯示溫度，控制面板的刻度盤鎖住
const acShowsTemp = (it) => it.kind === "ac" && it.setpoint != null && !(it.on && it.mode === 7);
// 這台冷氣有的模式（設備有告訴我們才照它的；沒有就全部列出）
const acModes = (it) => AC_MODES.filter(([m]) => m === 0 || !Array.isArray(it.modes) || it.modes.includes(m));
// 燈的顏色圓點：色溫用 mired（153 最冷白、500 最暖黃），彩色用 hex
const LIGHT_SWATCHES = [
  { ct: 454, css: "#ffb46b" }, { ct: 300, css: "#ffe2c0" }, { ct: 233, css: "#fff4e6" },
  { hex: "#ff8a1f", css: "#ff8a1f" }, { ct: 160, css: "#d6e4ff" },
];
function closeHomePanel() {
  if (!homePanel) return;
  const p = homePanel;
  homePanel = null;
  clearTimeout(p.sendTimer);
  clearTimeout(p.idle);
  p.flush();
  p.el.classList.remove("show");
  setTimeout(() => p.el.remove(), 200);
  homeAdjusting = false;
  setInteractive(false); // 滑鼠如果還在小組件上，下一次移動就會再打開
  setTimeout(() => loadHome(true), 600);
}
function openHomePanel(it, tile) {
  closeHomePanel();
  homeAdjusting = true;
  setInteractive(true);
  const spec = HOME_ADJUST[it.kind];
  const isAc = it.kind === "ac", isLight = it.kind === "light" || it.kind === "room";
  // 冷氣的「開／關」以電源為準（跟方塊一樣）；開著但模式讀到「關閉」（有些冷氣電源和模式分開記）就當成冷氣
  const acMode = (x) => (x.on ? (x.mode || 3) : 0);
  let value = spec.get(it), on = !!it.on, mode = acMode(it), color = it.color || "#ffe2c0";
  const el = document.createElement("div");
  el.className = "hm-pop-box" + (lightUI() ? " light" : "");
  el.innerHTML = `<button class="hm-pop-x" title="關閉（Esc）">✕</button>
      <div class="hm-pop-title"><b>${esc(homeName(it) === "燈光" ? `${it.name} 燈光` : homeName(it))}</b><small class="hm-pop-sub"></small></div>
      ${isAc ? `<div class="hm-dial"><svg viewBox="0 0 300 300">
            <defs><linearGradient id="hmCool" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#3f7cf0"/><stop offset="1" stop-color="#7cc8ff"/></linearGradient>
              <linearGradient id="hmHeat" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#ff7a1a"/><stop offset="1" stop-color="#ffb347"/></linearGradient>
              <linearGradient id="hmAuto" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#2fbf71"/><stop offset="1" stop-color="#7be0a8"/></linearGradient></defs>
            <path class="hm-dial-track" d=""/><path class="hm-dial-fill" d=""/><circle class="hm-dial-knob" r="17"/><circle class="hm-dial-dot" r="5"/></svg>
          <div class="hm-dial-mid"><small class="hm-verb"></small><b class="hm-big"></b><small class="hm-now"></small></div></div>
          <div class="hm-mode-wrap"><button class="hm-mode"><span></span>${UPDOWN}</button>
            <div class="hm-menu">${acModes(it).map(([m, n]) => `<button data-mode="${m}"><i>✓</i>${n}</button>`).join("")}</div></div>`
      : `<div class="hm-pill"><i></i><span class="hm-pill-ico">${icon(isLight ? "bulb" : "fan")}</span></div>
         ${isLight && (it.canColor || it.canCt) ? `<div class="hm-swatches">${LIGHT_SWATCHES.filter((w) => (w.hex ? it.canColor : it.canCt)).map((w, i) => `<button data-sw="${LIGHT_SWATCHES.indexOf(w)}" style="background:${w.css}"></button>`).join("")}
           ${it.canColor ? `<label class="hm-rainbow" title="自己挑顏色"><input type="color" value="#ff8a1f" /></label>` : ""}</div>` : ""}
         <button class="hm-power"></button>`}`;
  document.body.append(el);
  // 放在小組件旁邊，而且不要蓋到其他小組件：左、右、上、下依序找空位；
  // 都沒有完全空的地方，就挑蓋到最少的
  const card = tile?.closest(".card") || tile;
  const place = () => {
    const r = (card || document.body).getBoundingClientRect(), tr = (tile || card).getBoundingClientRect();
    const w = el.offsetWidth, h = el.offsetHeight, gap = 12, M = 8;
    const clampY = (y) => Math.max(M, Math.min(innerHeight - h - M, y));
    const clampX = (x) => Math.max(M, Math.min(innerWidth - w - M, x));
    const midY = clampY(tr.top + tr.height / 2 - h / 2), midX = clampX(tr.left + tr.width / 2 - w / 2);
    // 候選位置：小組件左右兩邊一路往外、上下各種高度，還有正上方、正下方
    const spots = [{ x: midX, y: r.top - h - gap }, { x: midX, y: r.bottom + gap }];
    for (let kx = 0; kx <= 40; kx++) for (let ky = -14; ky <= 14; ky++) {
      const y = clampY(midY + ky * 40);
      spots.push({ x: r.left - w - gap - kx * 40, y }, { x: r.right + gap + kx * 40, y });
    }
    const others = [...document.querySelectorAll(".card")].map((c) => c.getBoundingClientRect());
    const overlap = (s) => others.reduce((sum, o) => {
      const ox = Math.max(0, Math.min(s.x + w, o.right) - Math.max(s.x, o.left));
      const oy = Math.max(0, Math.min(s.y + h, o.bottom) - Math.max(s.y, o.top));
      return sum + ox * oy;
    }, 0);
    const inside = (s) => s.x >= M && s.y >= M && s.x + w <= innerWidth - M && s.y + h <= innerHeight - M;
    let best = null;
    for (const sp of spots) {
      const fit = inside(sp) ? sp : { x: clampX(sp.x), y: clampY(sp.y) };
      // 先求不蓋到小組件、在螢幕內，再求離按的那格最近
      const score = (overlap(fit) > 0 ? 1e7 + overlap(fit) : 0) + (inside(sp) ? 0 : 1e6) + Math.hypot(fit.x + w / 2 - (tr.left + tr.width / 2), fit.y + h / 2 - (tr.top + tr.height / 2));
      if (!best || score < best.score) best = { ...fit, score };
    }
    el.style.left = best.x + "px";
    el.style.top = best.y + "px";
    fitPopGlass(el, best.x, best.y);
  };

  // 冷氣刻度盤：270° 的弧，16°～30°
  const C = 150, R = 118, A0 = 135, SPAN = 270;
  const pt = (deg) => [C + R * Math.cos((deg * Math.PI) / 180), C + R * Math.sin((deg * Math.PI) / 180)];
  const arc = (d0, d1) => { const [x0, y0] = pt(d0), [x1, y1] = pt(d1); return `M${x0} ${y0} A${R} ${R} 0 ${d1 - d0 > 180 ? 1 : 0} 1 ${x1} ${y1}`; };
  const frac = () => (value - spec.min) / (spec.max - spec.min);
  let prevAc = null; // 換模式之前的樣子（冷氣不接受就換回來）
  let errorUntil = 0; // 顯示錯誤訊息的期間，標題下面那行先不要蓋掉
  const tempLocked = () => isAc && (mode === 0 || mode === 7); // 關著或送風：不能調溫度
  const render = () => {
    const sub = el.querySelector(".hm-pop-sub");
    if (isAc) {
      el.classList.toggle("locked", tempLocked());
      el.classList.toggle("fanonly", mode === 7);
      const deg = A0 + frac() * SPAN, [kx, ky] = pt(deg);
      el.querySelector(".hm-dial-track").setAttribute("d", arc(A0, A0 + SPAN));
      const fill = el.querySelector(".hm-dial-fill");
      fill.setAttribute("d", arc(A0, Math.max(A0 + 0.5, deg)));
      fill.setAttribute("stroke", mode === 4 ? "url(#hmHeat)" : mode === 1 ? "url(#hmAuto)" : "url(#hmCool)");
      for (const c of el.querySelectorAll(".hm-dial-knob, .hm-dial-dot")) { c.setAttribute("cx", kx); c.setAttribute("cy", ky); }
      // 送風不控溫：中間大字改成室溫，刻度盤不能拖
      const fanOnly = mode === 7 && it.temp != null;
      el.querySelector(".hm-verb").textContent = fanOnly ? "室溫" : mode === 0 ? "關閉" : AC_VERB[mode] || "";
      el.querySelector(".hm-big").textContent = Number(fanOnly ? it.temp : value).toFixed(1);
      el.querySelector(".hm-now").textContent = it.temp != null && !fanOnly ? `室溫 ${Number(it.temp).toFixed(1)}°` : "";
      el.querySelector(".hm-mode span").textContent = AC_MODE_NAMES[mode] || "冷氣";
      el.querySelectorAll(".hm-menu [data-mode]").forEach((b) => b.classList.toggle("on", Number(b.dataset.mode) === mode));
      if (Date.now() > errorUntil) sub.textContent = fanOnly ? "送風中" : it.temp != null ? `目前 ${Number(it.temp).toFixed(1)}°` : mode === 0 ? "關閉" : "";
      el.classList.toggle("off", mode === 0);
    } else {
      el.querySelector(".hm-pill i").style.height = (on ? frac() * 100 : 0) + "%";
      el.querySelector(".hm-pill").style.setProperty("--c", isLight ? color : "#ffffff");
      sub.textContent = on ? spec.label(value) : "關閉";
      const pw = el.querySelector(".hm-power");
      if (pw) pw.textContent = on ? "關閉" : "打開";
    }
  };
  // 改了之後 0.4 秒才送（拖的時候不會一直送）
  const pending = {};
  const flush = () => {
    const v = { ...pending };
    for (const k of Object.keys(pending)) delete pending[k];
    if ("mode" in v) api.homeAdjust(it.id, { mode: v.mode }).then((r) => {
      if (!r?.error) return;
      // 冷氣不接受這個模式：說出來，然後照冷氣真正的狀態顯示（不要假裝成功）
      if (r.badMode && Array.isArray(it.modes)) it.modes = it.modes.filter((m) => m !== r.badMode);
      el.querySelector(`.hm-menu [data-mode="${r.badMode}"]`)?.remove();
      if (prevAc) { Object.assign(it, prevAc); mode = acMode(it); on = !!it.on; render(); }
      lastTouch = 0;
      errorUntil = Date.now() + 4000;
      el.querySelector(".hm-pop-sub").textContent = r.error;
      loadHome(true);
    });
    if ("on" in v) api.homeSet(it.id, v.on);
    if ("color" in v) api.homeAdjust(it.id, { color: v.color });
    if ("value" in v) api.homeAdjust(it.id, spec.send(v.value));
  };
  // 手機、Hue App 或設備本身改了：面板跟著變（自己剛動過的 3 秒內不蓋掉，免得拉到一半跳回去）
  let lastTouch = 0;
  const sync = (fresh) => {
    if (Date.now() - lastTouch < 3000 || Object.keys(pending).length) return;
    Object.assign(it, fresh);
    on = !!it.on;
    if (isAc) mode = acMode(it);
    if (!isAc && it.color) color = it.color;
    value = spec.get(it);
    render();
  };
  homePanel = { el, flush, sync, id: it.id, sendTimer: null };
  const queue = (k, v) => { lastTouch = Date.now(); pending[k] = v; clearTimeout(homePanel.sendTimer); homePanel.sendTimer = setTimeout(flush, 400); };
  const setValue = (v) => {
    if (tempLocked()) return;
    const nv = spec.clamp(v);
    if (nv === value && (on || isAc)) return;
    value = nv;
    if (!isAc && !on) { on = true; }
    spec.apply(it, value); render(); queue("value", value);
  };
  const step = (dir) => setValue(value + dir * spec.step);

  if (isAc) {
    const svg = el.querySelector(".hm-dial svg");
    const fromPointer = (e) => {
      const r = svg.getBoundingClientRect();
      let a = (Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180) / Math.PI;
      a = ((a - A0) % 360 + 360) % 360;              // 從刻度盤起點量起
      if (a > SPAN) a = a > SPAN + (360 - SPAN) / 2 ? 0 : SPAN; // 下面缺口：靠近哪端就到哪端
      setValue(spec.min + (a / SPAN) * (spec.max - spec.min));
    };
    svg.addEventListener("pointerdown", (e) => { svg.setPointerCapture(e.pointerId); svg.dataset.drag = "1"; fromPointer(e); });
    svg.addEventListener("pointermove", (e) => svg.dataset.drag && fromPointer(e));
    svg.addEventListener("pointerup", () => delete svg.dataset.drag);
    // 模式選單（照 iPhone：圓角毛玻璃、選中的打勾）
    const wrap = el.querySelector(".hm-mode-wrap");
    el.querySelector(".hm-mode").addEventListener("click", () => wrap.classList.toggle("open"));
    el.addEventListener("pointerdown", (e) => { if (!e.target.closest(".hm-mode-wrap")) wrap.classList.remove("open"); }); // 點選單外面＝收起選單
    el.querySelectorAll(".hm-menu [data-mode]").forEach((b) => b.addEventListener("click", () => {
      wrap.classList.remove("open");
      prevAc = { mode: it.mode, on: it.on };
      mode = Number(b.dataset.mode); it.mode = mode || it.mode; on = mode !== 0; it.on = on;
      render();
      if (mode === 0) queue("on", false); else { delete pending.on; queue("mode", mode); }
    }));
  } else {
    const pill = el.querySelector(".hm-pill");
    const fromY = (y) => { const b = pill.getBoundingClientRect(); return spec.min + (1 - (y - b.top) / b.height) * (spec.max - spec.min); };
    pill.addEventListener("pointerdown", (e) => { pill.setPointerCapture(e.pointerId); pill.dataset.drag = "1"; setValue(fromY(e.clientY)); });
    pill.addEventListener("pointermove", (e) => pill.dataset.drag && setValue(fromY(e.clientY)));
    pill.addEventListener("pointerup", () => delete pill.dataset.drag);
    el.querySelectorAll("[data-sw]").forEach((b) => b.addEventListener("click", () => {
      const w = LIGHT_SWATCHES[Number(b.dataset.sw)];
      color = w.css; on = true; render();
      queue("color", w.hex ? { hex: w.hex } : { ct: w.ct });
    }));
    // 挑顏色會開 Windows 的調色盤視窗：這時候不要因為「切到別的視窗」就把面板關掉
    el.querySelector(".hm-rainbow input")?.addEventListener("click", () => { homePanel.picking = true; });
    el.querySelector(".hm-rainbow input")?.addEventListener("input", (e) => { color = e.target.value; on = true; render(); queue("color", { hex: e.target.value }); });
    el.querySelector(".hm-power")?.addEventListener("click", () => { on = !on; it.on = on; render(); queue("on", on); });
  }
  el.addEventListener("wheel", (e) => { e.preventDefault(); step(e.deltaY < 0 ? 1 : -1); }, { passive: false });
  homePanel.keys = (e) => {
    if (["ArrowUp", "ArrowRight"].includes(e.key)) { e.preventDefault(); step(1); }
    if (["ArrowDown", "ArrowLeft"].includes(e.key)) { e.preventDefault(); step(-1); }
  };
  el.querySelector(".hm-pop-x").addEventListener("click", closeHomePanel);
  // 一段時間沒動就自己收起來（萬一點到別的地方沒收到，也不會一直卡著）
  const touch = () => { if (!homePanel) return; clearTimeout(homePanel.idle); homePanel.idle = setTimeout(closeHomePanel, 10000); };
  el.addEventListener("pointerdown", touch);
  el.addEventListener("wheel", touch, { passive: true });
  el.addEventListener("pointermove", touch, { passive: true });
  touch();
  render();
  place(); // 內容畫好、高度確定之後才決定放哪裡
  requestAnimationFrame(() => el.classList.add("show"));
}
// 點面板以外的地方、或切到別的視窗：關掉
document.addEventListener("pointerdown", (e) => {
  if (homePanel && !e.target.closest(".hm-pop-box") && !e.target.closest("[data-hid]")) closeHomePanel();
}, true);
window.addEventListener("blur", () => { if (!homePanel?.picking) closeHomePanel(); });
window.addEventListener("focus", () => { if (homePanel) homePanel.picking = false; });
// 右鍵選單「排列家庭方塊」
api.onHomeArrange?.((key) => {
  const pane = instances.get(key)?.panes.get("home");
  if (!pane) return;
  pane.closest(".stack-scroll") && pane.scrollIntoView({ block: "nearest" });
  WIDGETS.home.arrange(pane, true);
});
const endArrange = () => document.querySelectorAll(".pane.home.arranging").forEach((p) => WIDGETS.home.arrange(p, false));
document.addEventListener("pointerdown", (e) => { if (!e.target.closest?.(".pane.home.arranging")) endArrange(); }, true);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") endArrange(); });
document.addEventListener("keydown", (e) => {
  if (!homePanel) return;
  if (e.key === "Escape") closeHomePanel(); else homePanel.keys?.(e);
});

WIDGETS.home = {
  // 方塊是 <button>，拖曳那段程式不會處理按鈕上的點擊，所以這裡自己聽 click
  // 點一下：開／關（場景是套用）
  // 調整（燈＝亮度、冷氣＝溫度、電扇＝風速）：長按 0.45 秒後左右或上下拖；或直接在方塊上滾滑鼠滾輪
  mount(pane, inst) {
    let press = null, wheel = null;
    pane.addEventListener("click", (e) => {
      const t = e.target.closest("[data-hid]");
      if (t?.dataset.skipClick) { delete t.dataset.skipClick; return; } // 剛剛是長按，不要再切換開關
      if (pane.classList.contains("arranging")) return; // 排列模式：點了不開關
      WIDGETS.home.tap(pane, inst, e.target);
    });
    const begin = (t) => {
      const it = store.home?.items?.find((x) => x.id === t.dataset.hid);
      const spec = it && HOME_ADJUST[it.kind];
      if (!spec) return null;
      homeAdjusting = true;
      t.classList.add("adjust");
      const v = spec.get(it);
      WIDGETS.home.showValue(t, spec, v);
      return { t, it, spec, start: v, cur: v };
    };
    const finish = (p) => {
      p.t.dataset.skipClick = "1";
      setTimeout(() => delete p.t.dataset.skipClick, 400);
      p.spec.apply(p.it, p.cur);
      api.homeAdjust(p.it.id, p.spec.send(p.cur)).finally(() => setTimeout(() => { homeAdjusting = false; p.t.classList.remove("adjust"); loadHome(true); }, 500));
    };
    // 換順序：右鍵「排列家庭方塊」進入排列模式（方塊會晃），直接拖；按住 Alt 拖也可以。放開就記住
    let reorder = null;
    const arranging = () => pane.classList.contains("arranging");
    pane.addEventListener("pointerdown", (e) => {
      const t = e.target.closest("[data-hid]");
      if (!t || e.button !== 0 || !(e.altKey || arranging())) return;
      e.stopImmediatePropagation();
      reorder = { t, id: e.pointerId, moved: false };
      t.setPointerCapture?.(e.pointerId);
      t.classList.add("lifting");
      homeAdjusting = true; // 拖的時候不要被定時讀取重畫
    }, true);
    pane.addEventListener("pointermove", (e) => {
      if (!reorder) return;
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest?.("[data-hid]");
      if (!over || over === reorder.t || over.parentNode !== reorder.t.parentNode) return;
      const tiles = [...over.parentNode.children];
      const after = tiles.indexOf(over) > tiles.indexOf(reorder.t);
      over.parentNode.insertBefore(reorder.t, after ? over.nextSibling : over);
      reorder.moved = true;
    }, true);
    const endReorder = () => {
      if (!reorder) return;
      const r = reorder;
      reorder = null;
      r.t.classList.remove("lifting");
      homeAdjusting = false;
      if (!r.moved) return;
      r.t.dataset.skipClick = "1";
      setTimeout(() => delete r.t.dataset.skipClick, 400);
      // 新順序：畫面上這幾格的順序，後面接其他（沒顯示的）照原本的順序
      const shown = [...r.t.parentNode.children].map((x) => x.dataset.hid);
      const rest = homeItems(store.home || {}).map((x) => x.id).filter((id) => !shown.includes(id));
      const order = [...shown, ...rest];
      if (store.home?.prefs) store.home.prefs.order = order;
      pane.__html = null;
      api.huePrefs({ order });
    };
    pane.addEventListener("pointerup", endReorder, true);
    pane.addEventListener("pointercancel", endReorder, true);
    pane.addEventListener("pointerdown", (e) => {
      const t = e.target.closest("[data-hid]");
      if (!t || e.button !== 0 || e.altKey || arranging()) return;
      press = { t, x: e.clientX, y: e.clientY, id: e.pointerId, adj: null };
      press.timer = setTimeout(() => {
        if (!press) return;
        // 長按：跟 iPhone「家庭」一樣跳出控制面板（燈＝亮度條、冷氣＝溫度和模式、電扇＝風速）
        const it = store.home?.items?.find((x) => x.id === t.dataset.hid);
        press = null;
        if (!it || !HOME_ADJUST[it.kind]) return;
        t.dataset.skipClick = "1";
        setTimeout(() => delete t.dataset.skipClick, 600);
        openHomePanel(it, t);
      }, 450);
    });
    pane.addEventListener("pointermove", (e) => {
      const a = press?.adj;
      if (!a) return;
      // 左右或上下都可以：看哪個方向拖得多（往右、往上＝增加）
      const r = a.t.getBoundingClientRect();
      const dx = (e.clientX - press.x) / (r.width || 120), dy = (press.y - e.clientY) / (r.height || 80);
      const d = Math.abs(dx) >= Math.abs(dy) ? dx : dy;
      a.cur = a.spec.clamp(a.start + d * (a.spec.max - a.spec.min));
      WIDGETS.home.showValue(a.t, a.spec, a.cur);
    });
    const end = () => {
      if (!press) return;
      clearTimeout(press.timer);
      clearTimeout(press.guard);
      const p = press;
      press = null;
      if (p.adj) finish(p.adj);
    };
    pane.addEventListener("pointerup", end);
    pane.addEventListener("pointercancel", end);
    // 滑鼠滾輪：往上增加、往下減少；停下來 0.6 秒才送出
    pane.addEventListener("wheel", (e) => {
      const t = e.target.closest("[data-hid]");
      if (!t || press || arranging()) return;
      e.preventDefault();
      if (!wheel || wheel.t !== t) {
        if (wheel) { clearTimeout(wheel.timer); finish(wheel); }
        wheel = begin(t);
        if (!wheel) return;
      }
      wheel.cur = wheel.spec.clamp(wheel.cur + (e.deltaY < 0 ? 1 : -1) * wheel.spec.step);
      WIDGETS.home.showValue(t, wheel.spec, wheel.cur);
      clearTimeout(wheel.timer);
      wheel.timer = setTimeout(() => { const w = wheel; wheel = null; finish(w); }, 600);
    }, { passive: false });
    setTimeout(() => loadHome(true), 0); // 等小組件登記好再讀（不然第一次會被略過，要等 10 秒）
  },
  // 排列模式：方塊輕輕晃、右上角「完成」；按完成、Esc、點小組件外面都會結束
  arrange(pane, on) {
    pane.classList.toggle("arranging", on);
    // 「完成」放在卡片上（不放在方塊那層，定時重畫方塊時才不會被洗掉）；按下去＝點到排列區外面，就結束了
    const card = pane.closest(".card");
    card?.querySelector(".hm-done")?.remove();
    if (on && card) {
      const b = document.createElement("button");
      b.className = "hm-done";
      b.textContent = "完成";
      card.append(b);
    }
  },
  showValue(t, spec, v) {
    const pane = t.closest(".pane");
    if (pane) pane.__html = null; // 直接改了方塊，下次一定要重畫（不然會卡在「100%」）
    t.style.setProperty("--bri", Math.round(((v - spec.min) / (spec.max - spec.min)) * 100) + "%");
    const st = t.querySelector("small");
    if (st) st.textContent = spec.label(v);
  },
  tap(pane, inst, target) {
    if (target.closest("[data-setup]")) return api.mgrOpen("home");
    const t = target.closest("[data-hid]");
    if (!t) return;
    pane.__html = null;
    if (/^[svz]/.test(t.dataset.hid) || t.dataset.hid === "off") {
      // 場景：點一下套用；正在用的場景再點一下＝關掉那個房間的燈
      const turnOff = /^[vz]/.test(t.dataset.hid) && t.dataset.on === "1";
      t.classList.toggle("on", !turnOff);
      t.dataset.on = turnOff ? "0" : "1";
      const st = t.querySelector("small");
      const sub = st?.textContent;
      // 同一個房間一次只有一個場景：馬上把其他格關掉，資料也一起改，中途重畫才不會閃回去
      const items = store.home?.items || [], me = items.find((x) => x.id === t.dataset.hid);
      if (me?.kind === "scene") for (const x of items) {
        if (x.kind !== "scene" || x.room !== me.room) continue;
        x.on = x === me && !turnOff;
        const tile = x !== me && pane.querySelector(`[data-hid="${CSS.escape(x.id)}"]`);
        if (tile) { tile.classList.remove("on"); tile.dataset.on = "0"; }
      }
      if (st) st.textContent = turnOff ? "關閉中…" : "套用中…";
      api.homeSet(t.dataset.hid, !turnOff).then((r) => {
        if (st) st.textContent = r?.error ? `失敗：${r.error}` : turnOff ? "已關閉" : "已套用";
        setTimeout(() => { if (st) st.textContent = sub; loadHome(true); }, r?.error ? 4000 : 1500);
      });
      return;
    }
    const on = t.dataset.on !== "1";
    // 先在畫面上切換（感覺比較快），再真的送出；失敗的話下一次讀取會改回來
    t.dataset.on = on ? "1" : "0";
    t.classList.toggle("on", on);
    const st = t.querySelector("small");
    if (st) st.textContent = on ? "開啟" : "關閉";
    const it = store.home?.items?.find((x) => x.id === t.dataset.hid);
    if (it) it.on = on;
    api.homeSet(t.dataset.hid, on).then(() => setTimeout(() => loadHome(true), 700));
  },
  render(pane, inst) {
    const d = store.home;
    if (!d) { setHTML(pane, `<div class="setup-msg"><small>讀取中…</small></div>`); setTimeout(() => loadHome(true), 0); return; }
    if (d.needSetup) {
      setHTML(pane, `<button class="setup-msg" data-setup><span class="hm-ico big">${icon("home")}</span><p>連接 Hue 或 Matter 設備</p><small>${esc(d.error || "點這裡設定")}</small></button>`);
      return;
    }
    if (d.error && !d.items) {
      setHTML(pane, `<div class="setup-msg"><span class="hm-ico big">${icon("home")}</span><p>${esc(d.error)}</p><small>電腦和 Bridge 要在同一個網路</small></div>`);
      return;
    }
    const list = homeItems(d).slice(0, HOME_TILES[inst.size] || 4);
    if (!list.length) { setHTML(pane, `<button class="setup-msg" data-setup><small>沒有要顯示的燈，點這裡選</small></button>`); return; }
    if (inst.size === "l") {
      setHTML(pane, `<div class="hm hm-list">${list.map((it) => `<button class="hm-tile hm-row ${it.kind} ${it.on ? "on" : ""} ${it.reachable === false ? "dead" : ""}" data-hid="${esc(it.id)}" data-on="${it.on ? 1 : 0}" title="${esc(homeName(it))}">
        <span class="hm-ico"${homeTint(it)}>${acShowsTemp(it) ? `<span class="hm-temp">${Number(it.setpoint).toFixed(1)}°</span>` : homeIcon(it)}</span>
        <span class="hm-text">${it.kind === "scene" ? "" : `<small>${esc(it.kind === "room" ? it.name : it.room || "")}</small>`}<b>${esc(homeName(it))}</b>${homeState(it) ? `<small class="st">${esc(homeState(it))}</small>` : ""}</span></button>`).join("")}</div>`);
      return;
    }
    setHTML(pane, `<div class="hm hm-${inst.size}">${list.map((it) => `<button class="hm-tile ${it.kind} ${it.on ? "on" : ""} ${it.reachable === false ? "dead" : ""}" data-hid="${esc(it.id)}" data-on="${it.on ? 1 : 0}" title="${esc(homeTop(it) ? homeTop(it) + " " : "")}${esc(homeName(it))}">
      <span class="hm-ico"${homeTint(it)}>${acShowsTemp(it) ? `<span class="hm-temp">${Number(it.setpoint).toFixed(1)}°</span>` : homeIcon(it)}</span>
      <span class="hm-text"><small>${esc(homeTop(it))}</small><b>${esc(homeName(it))}</b></span></button>`).join("")}</div>`);
  },
};

/* ───────── Google 日曆 ───────── */
function evTime(ev) {
  if (ev.allDay) return "整天";
  const s = new Date(ev.start), e = new Date(ev.end);
  return sameDay(s, e) ? `${hhmm(s)}–${hhmm(e)}` : hhmm(s);
}
const evHTML = (ev) => `<div class="cal-ev${ev.allDay ? " all-day" : ""}" data-ev="${esc(ev.id || "")}" style="--c:${esc(ev.color)}"><b>${esc(ev.title)}</b><small>${evTime(ev)}</small></div>`;
const upcoming = (events, now) => events.filter((e) => (e.allDay ? e.end - 1 : e.end) >= (e.allDay ? dayStart(now).getTime() : now.getTime()));
function groupedList(events, max, now) {
  let html = "", last = "", lastDay = null;
  const dayOf = (ev) => dayStart(new Date(Math.max(ev.start, dayStart(now).getTime()))).getTime();
  for (const ev of events.slice(0, max)) {
    const d = new Date(dayOf(ev));
    const label = sameDay(d, now) ? "今天" : `${d.getMonth() + 1}月${d.getDate()}日${WEEK[d.getDay()]}`;
    if (label !== last) { html += `<div class="cal-head">${label}</div>`; last = label; }
    html += evHTML(ev);
    lastDay = d.getTime();
  }
  // 最後那天還有放不下的行程：「其他 N 個行程」（跟 iPhone 一樣）
  const more = events.slice(max).filter((ev) => dayOf(ev) === lastDay).length;
  if (more) html += `<div class="cal-more">其他 ${more} 個行程</div>`;
  return html;
}

WIDGETS.calendar = {
  // 點空白的地方（或月曆上的某一天）：跳出新增行程的面板；點行程：看行程細節（地點、說明、連結）
  tap(pane, inst, target) {
    if (target.closest("[data-setup]")) return api.mgrOpen("calendar");
    const evEl = target.closest(".cal-ev");
    if (evEl) {
      const ev = store.cal?.events?.find((e) => e.id && e.id === evEl.dataset.ev);
      if (ev) openEvPanel(ev, pane.closest(".card"));
      return;
    }
    if (target.closest(".cal-more")) return;
    const day = target.closest("[data-day]")?.dataset.day;
    openCalPanel(day ? new Date(Number(day)) : new Date(), pane.closest(".card"));
  },
  render(pane, inst) {
    const now = new Date();
    const cal = store.cal;
    if (!cal || cal.needSetup) {
      setHTML(pane, `<div class="setup-msg"><p>Google 日曆</p><small>還沒加入行事曆</small><span class="setup-btn" data-setup>去設定</span></div>`);
      return;
    }
    const events = upcoming(cal.events, now);
    const l = lunar(now);
    const lunarDate = l.day ? "農曆" + l.month + l.day : "";
    const todayBlock = `<div class="cal-today">
      <span class="cal-week">${WEEK[now.getDay()]}</span><span class="cal-day">${now.getDate()}</span>
      ${lunarDate ? `<span class="cal-lunar">${lunarDate}</span>` : ""}</div>`;
    if (inst.size === "s") {
      const next = events[0];
      const when = next && !sameDay(new Date(Math.max(next.start, now.getTime())), now)
        ? `<div class="cal-head">${new Date(next.start).getMonth() + 1}月${new Date(next.start).getDate()}日</div>` : "";
      setHTML(pane, `<div class="cal">${todayBlock}${next
        ? `<div class="cal-list">${when}${evHTML(next)}</div>`
        : `<span class="cal-empty">沒有接下來的行程</span>`}</div>`);
      return;
    }
    if (inst.size === "m") {
      setHTML(pane, `<div class="cal">${todayBlock}<div class="cal-list">${events.length ? groupedList(events, 2, now) : `<span class="cal-empty">接下來沒有行程</span>`}</div></div>`);
      return;
    }
    const first = new Date(now.getFullYear(), now.getMonth(), 1);
    const startGrid = new Date(first); startGrid.setDate(1 - first.getDay());
    const hasEvent = new Set(cal.events.map((e) => dayStart(new Date(e.start)).getTime()));
    let grid = WEEK_SHORT.map((w) => `<span class="wd">${w}</span>`).join("");
    // 完整週列，遇到六週的月份也保留相同的行程空間。
    const count = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const weekRows = Math.ceil((first.getDay() + count) / 7);
    for (let i = 0; i < weekRows * 7; i++) {
      const d = new Date(startGrid); d.setDate(startGrid.getDate() + i);
      const cls = [d.getMonth() !== now.getMonth() ? "other" : "", sameDay(d, now) ? "today" : "", hasEvent.has(d.getTime()) ? "has" : "", i % 7 === 0 || i % 7 === 6 ? "we" : ""].join(" ");
      grid += `<span class="${cls}" data-day="${d.getTime()}">${d.getDate()}</span>`;
    }
    setHTML(pane, `<div class="cal">
      <div class="cal-month-head"><b>${now.getMonth() + 1}月</b><small>${WEEK[now.getDay()]}${lunarDate ? "・" + lunarDate : ""}</small></div>
      <div class="cal-grid" style="--weeks:${weekRows}">${grid}</div>
      <div class="cal-list">${events.length ? groupedList(events, 2, now) : `<span class="cal-empty">接下來沒有行程</span>`}</div></div>`);
  },
};
setInterval(() => refresh("calendar"), 60 * 1000); // 過了時間的行程會消失、跨日會換日期

/* ───────── 日曆：新增行程（真的寫進 Google 日曆） ─────────
   不用系統的下拉選單和日期挑選視窗（它們會跳出另一個視窗，小組件會以為被切走而卡住），全部自己畫 */
let calPanel = null;
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function closeCalPanel() {
  if (!calPanel) return;
  const p = calPanel;
  calPanel = null;
  p.el.classList.remove("show");
  setTimeout(() => p.el.remove(), 200);
  setInteractive(false);
}
// 彈出視窗放在小組件旁邊：左邊放得下就放左邊，不然放右邊；上下盡量對齊小組件、不超出螢幕
function placeCalPop(el, card) {
  const r = card.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight, gap = 12, M = 8;
  const x = r.left - w - gap >= M ? r.left - w - gap : Math.min(innerWidth - w - M, r.right + gap);
  const y = Math.max(M, Math.min(innerHeight - h - M, r.top));
  el.style.left = x + "px";
  el.style.top = y + "px";
  fitPopGlass(el, x, y);
}

/* ───────── 日曆：點行程看細節（像 iPhone 的行程詳細資料） ───────── */
// 文字裡的網址變成可以點的連結（其他照原樣、換行保留）
function linkify(text) {
  const re = /\bhttps?:\/\/[^\s<>"'）】」]+/g;
  // 網址最後的標點不算；右括號只有在網址裡沒有對應的左括號時才不算（像「(看這裡 https://…)」）
  const trim = (u) => {
    for (;;) {
      const t = u.replace(/[.,;:!?。，、]+$/, "");
      if (t.endsWith(")") && (t.match(/\(/g) || []).length < (t.match(/\)/g) || []).length) u = t.slice(0, -1);
      else return t;
    }
  };
  let out = "", i = 0;
  for (const m of String(text).matchAll(re)) {
    const url = trim(m[0]);
    out += esc(text.slice(i, m.index)) + `<a class="ev-link" data-url="${esc(url)}">${esc(url.replace(/^https?:\/\//, "").slice(0, 60))}${url.length > 68 ? "…" : ""}</a>`;
    i = m.index + url.length;
  }
  return (out + esc(text.slice(i))).replace(/\n/g, "<br>");
}
// 日曆的彈出視窗（新增行程、行程詳細資料）共用的外殼：關掉其他面板、建好視窗、接收滑鼠、拿鍵盤（Esc 才能關）
function openCalShell(extraClass) {
  closeCalPanel();
  closeHomePanel?.();
  const el = document.createElement("div");
  el.className = `hm-pop-box cal-pop ${extraClass}` + (lightUI() ? " light" : "");
  document.body.append(el);
  calPanel = { el };
  setInteractive(true);
  api.hostFocus?.();
  return el;
}
const calTop = (title, right = `<span class="cs-round ghost"></span>`) =>
  `<div class="cs-top"><button class="cs-round" data-x title="關閉（Esc）">✕</button><b>${title}</b>${right}</div>`;
// 上午／下午 h:mm（spaced：「上午 9:00」，新增行程的按鈕用）
const ampm = (h, m, spaced) => `${h < 12 ? "上午" : "下午"}${spaced ? " " : ""}${(h % 12) || 12}:${pad(m)}`;

function openEvPanel(ev, card) {
  const el = openCalShell("ev-pop");
  const s = new Date(ev.start), e = new Date(ev.end);
  const dLabel = (d) => `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${WEEK[d.getDay()]}`;
  const tLabel = (d) => ampm(d.getHours(), d.getMinutes());
  let when;
  if (ev.allDay) {
    const last = new Date(ev.end - 1);
    when = sameDay(s, last) ? `${dLabel(s)}<br>整天` : `${dLabel(s)} 到<br>${dLabel(last)}`;
  } else {
    when = sameDay(s, e) ? `${dLabel(s)}<br>${tLabel(s)} – ${tLabel(e)}` : `${dLabel(s)} ${tLabel(s)} 到<br>${dLabel(e)} ${tLabel(e)}`;
  }
  const mapUrl = ev.location ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(ev.location)}` : "";
  el.innerHTML = `
    ${calTop("行程詳細資料")}
    <div class="cs-body">
      <div class="ev-head" style="--c:${esc(ev.color)}"><i></i><div><h3>${esc(ev.title)}</h3>
        ${ev.location ? `<a class="ev-loc" data-url="${esc(mapUrl)}">${esc(ev.location)}</a>` : ""}
        <p class="ev-when">${when}</p></div></div>
      ${ev.meet ? `<button class="cp-btn primary ev-meet" data-url="${esc(ev.meet)}">加入視訊會議</button>` : ""}
      ${ev.calName ? `<div class="cs-grp"><div class="cs-row">行事曆<span class="cs-v ev-cal"><i style="background:${esc(ev.color)}"></i>${esc(ev.calName)}</span></div></div>` : ""}
      ${ev.notes ? `<div class="cs-grp ev-notes"><small>備註</small><p>${linkify(ev.notes)}</p></div>` : ""}
      ${ev.link ? `<button class="cp-btn ev-open" data-url="${esc(ev.link)}">在 Google 日曆打開</button>` : ""}
    </div>`;
  el.querySelector("[data-x]").addEventListener("click", closeCalPanel);
  el.addEventListener("click", (x) => {
    const u = x.target.closest("[data-url]")?.dataset.url;
    if (!u) return;
    x.preventDefault();
    api.calOpenLink?.(u);
  });
  placeCalPop(el, card);
  requestAnimationFrame(() => el.classList.add("show"));
}

async function openCalPanel(day, card) {
  const el = openCalShell("");
  const place = () => placeCalPop(el, card);
  // 只有說明文字的畫面（還沒登入、要重新登入…）
  const note = (body) => {
    el.innerHTML = `${calTop("新增行程")}${body}`;
    el.querySelector("[data-x]").addEventListener("click", closeCalPanel);
    place();
  };
  note(`<p class="cp-msg">讀取行事曆…</p>`);
  requestAnimationFrame(() => el.classList.add("show"));
  const w = await api.calWritable?.();
  if (calPanel?.el !== el) return;
  if (!w?.loggedIn) { note(`<p class="cp-msg">還沒登入 Google 日曆</p><button class="cp-btn primary" data-go>去設定</button>`); el.querySelector("[data-go]").addEventListener("click", () => { closeCalPanel(); api.mgrOpen("calendar"); }); return; }
  if (!w.canWrite) {
    note(`<p class="cp-msg">之前登入時只允許「讀取」。要從小組件新增行程，需要重新登入一次、允許「新增行程」。</p><button class="cp-btn primary" data-re>重新登入 Google</button>`);
    el.querySelector("[data-re]").addEventListener("click", async (e) => {
      e.target.disabled = true; e.target.textContent = "請在瀏覽器完成登入…";
      const r = await api.calRelogin();
      if (calPanel?.el !== el) return;
      if (r?.ok) openCalPanel(day, card); else { e.target.disabled = false; e.target.textContent = "重新登入 Google"; el.querySelector(".cp-msg").textContent = r?.error || "登入沒有完成"; }
    });
    return;
  }
  const cals = w.calendars || [];
  if (!cals.length) { note(`<p class="cp-msg">${esc(w.error || "沒有可以新增行程的行事曆")}</p>`); return; }

  // ── 狀態 ── 時間用「分鐘」（0～1439）；預設：下一個整點、一小時
  const now = new Date();
  const d0 = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const startMin = Math.min(23, now.getHours() + 1) * 60;
  const st = {
    start: new Date(d0), end: new Date(d0), sMin: startMin, eMin: Math.min(1439, startMin + 60),
    allDay: false, repeat: "none", remind: null, cal: (cals.find((c) => c.primary) || cals[0]).id,
    open: null, // 現在展開的是哪一個：sd／st／ed／et／repeat／cal／remind
    month: new Date(d0.getFullYear(), d0.getMonth(), 1),
  };
  const REPEATS = [["none", "永不"], ["daily", "每天"], ["weekly", "每週"], ["monthly", "每月"], ["yearly", "每年"]];
  const REMINDS = [[null, "行事曆預設"], [-1, "不提醒"], [0, "行程開始時"], [5, "5 分鐘前"], [10, "10 分鐘前"], [15, "15 分鐘前"], [30, "30 分鐘前"], [60, "1 小時前"], [120, "2 小時前"], [1440, "1 天前"], [2880, "2 天前"]];
  const dayLabel = (d) => `${d.getMonth() + 1}月${d.getDate()}日 週${WEEK_SHORT[d.getDay()]}`;
  const timeLabel = (m) => ampm(Math.floor(m / 60), m % 60, true);
  const hhmm2 = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  const calOf = () => cals.find((c) => c.id === st.cal) || cals[0];
  const sameD = (a, b) => a.getTime() === b.getTime();

  el.innerHTML = `
    ${calTop("新增行程", `<button class="cs-round ok" data-save title="新增（Enter）" disabled>✓</button>`)}
    <div class="cs-body">
      <div class="cs-grp cs-titlecard"><i class="cs-bar"></i><input class="cp-title" placeholder="標題" maxlength="300" /></div>
      <div class="cs-grp">
        <div class="cs-row">開始<span class="cs-v"><button class="cs-pill" data-k="sd"></button><button class="cs-pill" data-k="st"></button></span></div>
        <div class="cs-exp" data-for="s"></div>
        <div class="cs-row">結束<span class="cs-v"><button class="cs-pill" data-k="ed"></button><button class="cs-pill" data-k="et"></button></span></div>
        <div class="cs-exp" data-for="e"></div>
        <div class="cs-row">整日<span class="cs-v"><button class="cs-switch" data-allday role="switch"></button></span></div>
        <button class="cs-row cs-pick" data-k="repeat">重複<span class="cs-v"><span data-val="repeat"></span>${UPDOWN}</span></button>
        <div class="cs-exp" data-for="repeat"></div>
      </div>
      <div class="cs-hd">地點</div>
      <div class="cs-grp cp-locbox"><input class="cp-loc" placeholder="地點（打字會跳出建議）" maxlength="300" autocomplete="off" /><div class="cp-suggest" hidden></div></div>
      <div class="cs-hd">選項</div>
      <div class="cs-grp">
        <button class="cs-row cs-pick" data-k="cal">行事曆<span class="cs-v"><i class="cs-dot"></i><span data-val="cal"></span>${UPDOWN}</span></button>
        <div class="cs-exp" data-for="cal"></div>
        <button class="cs-row cs-pick" data-k="remind">提示<span class="cs-v"><span data-val="remind"></span>${UPDOWN}</span></button>
        <div class="cs-exp" data-for="remind"></div>
      </div>
      <div class="cs-grp"><textarea class="cp-notes" placeholder="附註" maxlength="4000" rows="2"></textarea></div>
      <p class="cp-msg err"></p>
    </div>`;
  const $q = (s) => el.querySelector(s);
  const title = $q(".cp-title");

  // 展開區：小月曆、時間清單、選項清单
  const monthHTML = (sel) => {
    const m = st.month, first = new Date(m.getFullYear(), m.getMonth(), 1);
    let g = WEEK_SHORT.map((w) => `<i>${w}</i>`).join("");
    for (let i = 0; i < 42; i++) {
      const d = new Date(first.getFullYear(), first.getMonth(), 1 - first.getDay() + i);
      if (i >= 35 && d.getMonth() !== m.getMonth()) break;
      const cls = [d.getMonth() !== m.getMonth() ? "o" : "", sameD(d, sel) ? "sel" : "", sameD(d, dayStart(new Date())) ? "today" : ""].join(" ");
      g += `<button class="${cls}" data-day="${d.getTime()}">${d.getDate()}</button>`;
    }
    return `<div class="cs-month"><div class="cs-mh"><b>${m.getFullYear()}年${m.getMonth() + 1}月</b><span><button data-mon="-1">‹</button><button data-mon="1">›</button></span></div><div class="cs-grid">${g}</div></div>`;
  };
  // 時間：照 iPhone 的滾輪（上午／下午、時、分 三欄，上下滾，停在中間那格的就是選到的）
  // 內容跟目前選的值無關（才不會每次改都重畫、捲動位置跳掉），選到哪格是用捲動位置表示
  const WHEEL = { ampm: ["上午", "下午"], hour: Array.from({ length: 12 }, (_, i) => String(i || 12)), min: Array.from({ length: 12 }, (_, i) => pad(i * 5)) };
  const timesHTML = () => `<div class="cs-wheel"><i class="cs-band"></i>${Object.entries(WHEEL).map(([k, items]) =>
    `<div class="cs-col" data-col="${k}">${items.map((t, i) => `<button data-wi="${i}">${t}</button>`).join("")}</div>`).join("")}</div>`;
  const WH = 34; // 一格的高度（跟 CSS 一樣）
  const wheelIdx = (m) => ({ ampm: m >= 720 ? 1 : 0, hour: Math.floor(m / 60) % 12, min: Math.round((m % 60) / 5) % 12 });
  // 把滾輪捲到目前的值（剛打開時）
  const syncWheel = (box, m, smooth) => {
    const idx = wheelIdx(m);
    box.querySelectorAll(".cs-col").forEach((c) => c.scrollTo({ top: idx[c.dataset.col] * WH, behavior: smooth ? "smooth" : "instant" }));
  };
  // 使用者滾完（停 0.12 秒）：讀三欄停在哪格，換回分鐘
  const readWheel = (box) => {
    const v = {};
    box.querySelectorAll(".cs-col").forEach((c) => { v[c.dataset.col] = Math.max(0, Math.min(11, Math.round(c.scrollTop / WH))); });
    return Math.min(1439, (v.ampm ? 720 : 0) + (v.hour % 12) * 60 + v.min * 5);
  };
  const listHTML = (items, cur, dot) => `<div class="cs-list">${items.map(([v, n, c]) => `<button data-opt="${esc(String(v))}" class="${v === cur ? "sel" : ""}">${dot ? `<i class="cs-dot" style="--c:${esc(c)}"></i>` : ""}<span>${esc(n)}</span><b>✓</b></button>`).join("")}</div>`;

  const paint = () => {
    const c = calOf();
    el.style.setProperty("--cal", c.color);
    $q('[data-k="sd"]').textContent = dayLabel(st.start);
    $q('[data-k="ed"]').textContent = dayLabel(st.end);
    $q('[data-k="st"]').textContent = timeLabel(st.sMin);
    $q('[data-k="et"]').textContent = timeLabel(st.eMin);
    $q('[data-k="st"]').hidden = $q('[data-k="et"]').hidden = st.allDay;
    $q("[data-allday]").classList.toggle("on", st.allDay);
    $q('[data-val="repeat"]').textContent = REPEATS.find(([v]) => v === st.repeat)[1];
    $q('[data-val="cal"]').textContent = c.name;
    $q('[data-val="remind"]').textContent = REMINDS.find(([v]) => v === st.remind)[1];
    el.querySelectorAll("[data-k]").forEach((b) => b.classList.toggle("act", b.dataset.k === st.open));
    $q("[data-save]").disabled = !title.value.trim();
    // 展開區
    const exp = { s: "", e: "", repeat: "", cal: "", remind: "" };
    if (st.open === "sd") exp.s = monthHTML(st.start);
    if (st.open === "st") exp.s = timesHTML();
    if (st.open === "ed") exp.e = monthHTML(st.end);
    if (st.open === "et") exp.e = timesHTML();
    if (st.open === "repeat") exp.repeat = listHTML(REPEATS, st.repeat);
    if (st.open === "cal") exp.cal = listHTML(cals.map((x) => [x.id, x.name, x.color]), st.cal, true);
    if (st.open === "remind") exp.remind = listHTML(REMINDS, st.remind);
    for (const [k, html] of Object.entries(exp)) {
      const box = $q(`.cs-exp[data-for="${k}"]`);
      const fresh = box.__html !== html || box.__open !== st.open;
      if (box.__html !== html) { box.innerHTML = html; box.__html = html; }
      box.hidden = !html;
      // 滾輪剛打開：捲到目前的時間；之後的滾動都監聽
      const wheel = fresh && box.querySelector(".cs-wheel");
      if (wheel) {
        const which = st.open;
        syncWheel(wheel, which === "st" ? st.sMin : st.eMin, false);
        let tm = null;
        wheel.querySelectorAll(".cs-col").forEach((c) => c.addEventListener("scroll", () => {
          clearTimeout(tm);
          tm = setTimeout(() => { if (st.open === which) setTime(which, readWheel(wheel)); }, 120);
        }, { passive: true }));
      }
      box.__open = st.open;
    }
    place();
  };
  // 滾輪選了時間：開始改了結束跟著移；結束不比開始晚就跨到隔天
  const setTime = (which, m) => {
    if (which === "st") { if (m === st.sMin) return; setStart(null, m); }
    else { if (m === st.eMin) return; st.eMin = m; if (sameD(st.end, st.start) && st.eMin <= st.sMin) st.end = new Date(st.start.getTime() + 864e5); }
    paint();
  };
  // 開始改了：結束跟著移，保持一樣長
  const dur = () => (st.end - st.start) / 6e4 + (st.eMin - st.sMin);
  const setStart = (date, min) => {
    const keep = dur();
    if (date) st.start = date;
    if (min != null) st.sMin = min;
    const endAbs = new Date(st.start.getTime() + (st.sMin + Math.max(st.allDay ? 0 : 15, keep)) * 6e4);
    st.end = dayStart(endAbs);
    st.eMin = st.allDay ? st.eMin : endAbs.getHours() * 60 + endAbs.getMinutes();
    if (st.allDay && st.end < st.start) st.end = new Date(st.start);
  };
  el.addEventListener("click", (e) => {
    const t = e.target.closest("button");
    if (!t || !el.contains(t)) return;
    if (t.matches("[data-x]")) return closeCalPanel();
    if (t.matches("[data-save]")) return save();
    if (t.matches("[data-allday]")) { st.allDay = !st.allDay; if (st.open === "st" || st.open === "et") st.open = null; return paint(); }
    if (t.dataset.k) { st.open = st.open === t.dataset.k ? null : t.dataset.k; if (st.open === "sd") st.month = new Date(st.start.getFullYear(), st.start.getMonth(), 1); if (st.open === "ed") st.month = new Date(st.end.getFullYear(), st.end.getMonth(), 1); return paint(); }
    if (t.dataset.mon) { st.month = new Date(st.month.getFullYear(), st.month.getMonth() + Number(t.dataset.mon), 1); return paint(); }
    if (t.dataset.day) {
      const d = new Date(Number(t.dataset.day));
      if (st.open === "sd") setStart(d, null);
      else { st.end = d; if (st.end < st.start) st.end = new Date(st.start); }
      st.open = null; return paint();
    }
    // 滾輪上點某一格：捲到那格（捲完會自己讀值）
    if (t.dataset.wi != null) {
      const col = t.closest(".cs-col");
      col.scrollTo({ top: Number(t.dataset.wi) * WH, behavior: "smooth" });
      return;
    }
    if (t.dataset.opt != null) {
      const v = t.dataset.opt;
      if (st.open === "repeat") st.repeat = v;
      if (st.open === "cal") st.cal = v;
      if (st.open === "remind") st.remind = v === "null" ? null : Number(v);
      st.open = null; return paint();
    }
  });
  title.addEventListener("input", paint);

  // 地點：邊打字邊跳出建議（停 0.3 秒才查；中文選字時不查）；↑↓ 選、Enter 或點一下填入
  const loc = $q(".cp-loc"), sug = $q(".cp-suggest");
  let sugItems = [], sugIdx = -1, sugTimer = null, sugSeq = 0;
  const showSug = () => {
    sug.hidden = !sugItems.length;
    sug.innerHTML = sugItems.map((it, i) => `<button data-i="${i}" class="${i === sugIdx ? "on" : ""}"><b>${esc(it.name)}</b>${it.addr ? `<small>${esc(it.addr)}</small>` : ""}</button>`).join("");
  };
  const pick = (i) => { const it = sugItems[i]; if (!it) return; loc.value = it.full; sugItems = []; sugIdx = -1; showSug(); };
  loc.addEventListener("input", (e) => {
    if (e.isComposing) return;
    clearTimeout(sugTimer);
    const q = loc.value.trim();
    if (!q) { sugItems = []; showSug(); return; } // 打一個字就開始找
    sugTimer = setTimeout(async () => {
      const seq = ++sugSeq;
      const r = await api.placeSearch?.(q);
      if (seq !== sugSeq || calPanel?.el !== el || loc.value.trim() !== q) return;
      sugItems = r || []; sugIdx = -1; showSug();
    }, 300);
  });
  loc.addEventListener("compositionend", () => loc.dispatchEvent(new Event("input")));
  loc.addEventListener("focus", () => { if (st.open) { st.open = null; paint(); } });
  loc.addEventListener("blur", () => setTimeout(() => { sugItems = []; showSug(); }, 150));
  sug.addEventListener("pointerdown", (e) => { const b = e.target.closest("[data-i]"); if (b) { e.preventDefault(); pick(Number(b.dataset.i)); } });

  const save = async () => {
    const t = title.value.trim();
    if (!t) { $q(".cp-msg").textContent = "請輸入標題"; title.focus(); return; }
    const btn = $q("[data-save]");
    btn.disabled = true; btn.textContent = "…";
    const r = await api.calAdd({
      calendarId: st.cal, title: t, allDay: st.allDay,
      startDate: ymd(st.start), endDate: ymd(st.end), start: hhmm2(st.sMin), end: hhmm2(st.eMin),
      location: loc.value, notes: $q(".cp-notes").value, repeat: st.repeat, remind: st.remind,
    });
    if (calPanel?.el !== el) return;
    if (r?.ok) {
      el.innerHTML = `<div class="cs-done"><b>✓ 已新增</b><small>${esc(t)}</small></div>`;
      setTimeout(closeCalPanel, 1200);
    } else {
      btn.disabled = false; btn.textContent = "✓";
      $q(".cp-msg").textContent = r?.error || "新增失敗";
    }
  };
  calPanel.escape = () => {
    if (sugItems.length) { sugItems = []; showSug(); return true; }
    if (st.open) { st.open = null; paint(); return true; }
    return false;
  };
  calPanel.keys = (e) => {
    if (e.target === loc && sugItems.length && !e.isComposing) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); sugIdx = (sugIdx + (e.key === "ArrowDown" ? 1 : -1) + sugItems.length) % sugItems.length; showSug(); return; }
      if (e.key === "Enter" && sugIdx >= 0) { e.preventDefault(); pick(sugIdx); return; }
    }
    if (e.key === "Enter" && !e.isComposing && e.target.matches("input")) { e.preventDefault(); save(); }
  };
  paint();
  setTimeout(() => title.focus(), 50);
}
// 點面板外面、按 Esc、切到別的視窗：關掉
document.addEventListener("pointerdown", (e) => { if (calPanel && !e.target.closest(".cal-pop")) closeCalPanel(); }, true);
document.addEventListener("keydown", (e) => {
  if (!calPanel) return;
  if (e.key === "Escape") { if (!calPanel.escape?.()) closeCalPanel(); } // 先收起建議或展開的清單，再按才關面板
  else calPanel.keys?.(e);
});
window.addEventListener("blur", () => closeCalPanel());

/* ───────── Pinterest ───────── */
const PIN_BADGE = `<span class="pn-badge" aria-label="Pinterest">P</span>`;

// Pinterest：小 1 張、中 3 張、大 6 張，隨機順序；每隔設定的時間（10～120 分鐘）一格一格淡入換下一批
const PIN_CELLS = { s: 1, m: 3, l: 6 };
WIDGETS.pinterest = {
  mount(pane, inst) {
    inst.slide = 0;
    inst.swappedAt = Date.now();
    inst.timers.push(setInterval(() => {
      const every = (store.pinInterval || 30) * 60 * 1000;
      if (paused || inst.el.matches(":hover") || Date.now() - inst.swappedAt < every) return;
      inst.swappedAt = Date.now();
      WIDGETS.pinterest.next(pane, inst);
    }, 20 * 1000));
  },
  tap(pane, inst, target) {
    if (target.closest("[data-setup]")) return api.mgrOpen("pinterest");
    const link = target.closest(".pn-cell")?.querySelector(".pn-photo.on")?.dataset.link;
    if (link) api.openPin(link);
  },
  // 一格換一張：先在背後載好再淡入（不會閃白）；載不到先試原本的網址，再不行就換下一張
  show(cell, p, inst, tries = 0) {
    const layers = cell.querySelectorAll(".pn-photo");
    const back = [...layers].find((l) => !l.classList.contains("on")) || layers[0];
    // 省記憶體：格子很小，不用載 600～736 寬的大圖（大圖解碼後一張就好幾 MB）。
    // 中、大的格子用 236 寬，小的用 474 寬；載不到再退回原本的網址
    const want = inst?.size === "s" ? "474x" : "236x";
    const sized = /^https:\/\/i\.pinimg\.com\//.test(p.img || "") ? p.img.replace(/\/(\d+x\d*|originals)\//, `/${want}/`).replace(/\.(png|gif|webp)$/i, ".jpg") : "";
    const urls = [sized, p.img, p.orig].filter((u, i, a) => u && a.indexOf(u) === i);
    const attempt = (k) => {
      const img = new Image();
      img.onload = () => {
        back.src = urls[k];
        back.dataset.link = p.link;
        back.alt = p.title || "";
        layers.forEach((l) => l.classList.toggle("on", l === back));
      };
      img.onerror = () => {
        if (k + 1 < urls.length) return attempt(k + 1);
        console.warn("pin image failed", urls.join(" | "));
        const pins = store.pins?.pins;
        if (inst && pins?.length > 1 && tries < 5) {
          inst.slide = (inst.slide + 1) % pins.length;
          WIDGETS.pinterest.show(cell, pins[inst.slide], inst, tries + 1);
        }
      };
      img.src = urls[k];
    };
    attempt(0);
  },
  next(pane, inst) {
    const pins = store.pins?.pins;
    if (!pins?.length) return;
    pane.querySelectorAll(".pn-cell").forEach((cell, i) => {
      inst.slide = (inst.slide + 1) % pins.length;
      const p = pins[inst.slide];
      setTimeout(() => WIDGETS.pinterest.show(cell, p, inst), i * 700); // 一格一格換
    });
  },
  render(pane, inst) {
    const r = store.pins;
    if (!r || r.needSetup || r.needBoard || r.loginExpired || (!r.pins && r.error)) {
      const msg = !r ? "讀取中…" : r.loginExpired ? "登入過期了" : r.needBoard ? "選一個要顯示的圖版" : r.error && !r.needSetup ? r.error : "還沒設定要顯示的圖";
      setHTML(pane, `<div class="setup-msg">${PIN_BADGE}<p>Pinterest</p><small>${esc(msg)}</small>${r ? `<span class="setup-btn" data-setup>去設定</span>` : ""}</div>`);
      return;
    }
    // 同一組圖就不重來（不然會跳回第一批）
    const sig = r.pins.map((p) => p.img).join("|");
    if (pane.__sig === sig) return;
    pane.__sig = sig;
    const n = PIN_CELLS[inst.size] || 1;
    pane.__html = null;
    const cell = `<div class="pn-cell"><img class="pn-photo" draggable="false" alt=""><img class="pn-photo" draggable="false" alt=""></div>`;
    pane.innerHTML = `<div class="pn-grid n${n}">${cell.repeat(n)}</div>`;
    inst.slide = Math.min(n, r.pins.length) - 1;
    pane.querySelectorAll(".pn-cell").forEach((cell, i) => WIDGETS.pinterest.show(cell, r.pins[i % r.pins.length], inst));
    inst.swappedAt = Date.now();
  },
};
async function loadPins() {
  if (!hasPane("pinterest")) return;
  const pins = await api.getPins();
  if (!hasPane("pinterest")) return;
  store.pins = pins;
  refresh("pinterest");
  // 抓不到（例如還沒連上網路）：2 分鐘後再試，不用等 30 分鐘
  clearTimeout(loadPins.retry);
  if (store.pins?.error && !store.pins?.pins?.length && !store.pins.loginExpired) loadPins.retry = setTimeout(loadPins, 2 * 60 * 1000);
}
setInterval(loadPins, 30 * 60 * 1000);
api.onPinsChanged?.(loadPins);

/* ───────── 從主程式來的資料 ───────── */
(async () => {
  const st = await api.getState();
  store.devices = st.devices || [];
  store.city = st.city;
  store.batteryPrefs = st.batteryPrefs || store.batteryPrefs;
  store.cal = await api.calGet();
  refresh(...Object.keys(WIDGETS));
  loadPins();
  loadWeather(true);
})();
api.onDevices((list) => { store.devices = list; refresh("battery"); });
api.onBatteryPrefs?.((p) => { store.batteryPrefs = p; refresh("battery"); });
api.onMedia?.((m) => {
  if (!hasPane("music")) return;
  store.media = m;
  syncSecondTimer();
  refresh("music");
});
api.onSpotifyFav?.((d) => { if (!hasPane("music")) return; store.spot = d; refresh("music"); });
api.onCalUpdate?.((d) => { store.cal = d; refresh("calendar"); });
// 筆電才顯示自己的電池；桌機（沒有電池時 Chromium 回報 100%、充電中、0 秒充飽）不顯示
navigator.getBattery?.().then((b) => {
  const read = () => {
    const isDesktop = b.charging && b.level === 1 && b.chargingTime === 0 && b.dischargingTime === Infinity;
    store.pc = isDesktop ? null : { level: b.level, charging: b.charging };
    refresh("battery");
  };
  read();
  b.addEventListener("levelchange", read);
  b.addEventListener("chargingchange", read);
});
// 網路恢復時（例如剛開機還沒連上 Wi-Fi，小組件抓不到東西）：全部重新抓一次，不用手動重新整理
let lastOnline = 0;
window.addEventListener("online", () => {
  if (Date.now() - lastOnline < 10000) return; // Wi-Fi 跳來跳去時不要一直重抓
  lastOnline = Date.now();
  setTimeout(() => {
    loadWeather(true); loadAqi(true); loadPins(); loadMedia(); loadSpotFav();
    api.calRefresh?.().then((d) => { if (d) { store.cal = d; refresh("calendar"); } }).catch(() => {});
  }, 3000); // 剛連上時 DNS 常常還沒好，等一下再抓
});
// 新加了天氣或 Pinterest 小組件時，馬上去抓資料
api.onHostLayout?.(() => setTimeout(() => { loadWeather(); loadAqi(); if (!store.pins) loadPins(); if (!store.media) loadMedia(); if (!store.spot) loadSpotFav(); }, 50));
// 第一次把小組件畫出來之後（等兩個畫面更新，確定真的畫到螢幕上了）告訴主程式可以把視窗顯示出來
api.onHostLayout?.(() => requestAnimationFrame(() => requestAnimationFrame(() => viewBusy.then(() => api.hostPainted?.()))));
