const $ = (id) => document.getElementById(id);
const notch = $("notch");

const SHOW_MS = 4500, CARD_MS = 8000; // 打開後停多久（會轉的卡片不看這個，轉完一圈就收）
const REST_MS = 500; // 轉完一圈，在正面停一下再收
let closeTimer = null;

let curSpin = null; // 正在轉的產品動畫
function stopSpin() {
  if (!curSpin) return;
  if (curSpin.stats.drawn > 1) window.api.spinStats(curSpin.stats);
  curSpin.stop();
  curSpin = null;
}

const isLevel = (n) => Number.isInteger(n) && n >= 0 && n <= 100;
// 這台裝置要用哪個圖、哪些動畫（INZONE 有讀到充電盒電量時，盒子跟耳機並排一起轉）
const brokenSpins = new Set(); // 播不出來的就不再試，直接用畫的
function artFor(device) {
  const type = deviceType(device.name, device.cod);
  const spin = device.shape === "card" ? deviceSpinFor(device.name, type, device.artwork) : null;
  const spins = !spin || brokenSpins.has(spin) ? [] : [spin];
  const box = spins.length && type === "inzone" && isLevel(device.box) ? deviceSpinFor("", "inzonecase") : null;
  if (box && !brokenSpins.has(box)) spins.push(box);
  return { spins, key: spins.join(), drawn: () => deviceArtFor(device.name, type, device.artwork) };
}
// 跟 iPhone 一樣，電量前面的小標示：白底圓圈挖空的 L、R
const badge = (letter) => `<svg class="mark" viewBox="0 0 16 16" role="img" aria-label="${letter}"><path fill-rule="evenodd" d="M8 0a8 8 0 1 0 0 16A8 8 0 1 0 8 0Z${letter === "L"
  ? "M5.7 4.1h1.8v6.2h3.2v1.6h-5Z" : "M5.2 4.1h3.4a2.4 2.4 0 0 1 1.2 4.5l1.7 3.3H9.5L8 8.9H7v3H5.2ZM7 5.6v1.9h1.4a.95.95 0 0 0 0-1.9Z"}"/></svg>`;
// 每個圓環：[標示, 電量, 充電中]。
// INZONE 有一耳還在盒子裡：左右分開顯示（盒子裡那耳是最後讀到的電量）；兩耳都拿出來：合成一個（取低的），不加標示
function ringsFor(device) {
  const { left, right, box, last } = device, out = [left, right].map(isLevel);
  if (!out[0] && !out[1]) return device.battery == null ? [] : [["", device.battery, device.charging === true]];
  const both = out[0] && out[1];
  const rings = both ? [["", Math.min(left, right), false]]
    : [left, right].map((n, i) => [badge("LR"[i]), out[i] ? n : isLevel(last?.[i]) ? last[i] : null, !out[i]]);
  if (device.shape === "card" && isLevel(box)) rings.push([both ? "" : deviceIcon("inzonecase").replace("ms dev", "case"), box, false]);
  return rings;
}
// 先在看不見的地方把動畫準備好（讀檔、解碼、畫好第一格）再換卡片；
// 以前是先換再準備，換裝置時產品會空白一下
async function prepareSpin(device) {
  const dev = $("dev"), { spins, key } = artFor(device);
  if (!key || (dev.dataset.deviceId === String(device.id) && dev.currentArt === key && !curSpin?.ended)) return null; // 轉完了又來通知就重轉一圈
  document.body.classList.add("card"); // 尺寸要照卡片的算
  const group = [];
  const made = spins.map((spin) => {
    const canvas = document.createElement("canvas");
    canvas.className = spins.length > 1 ? "art spin duo" : "art spin";
    canvas.style.cssText = "position:absolute;visibility:hidden";
    dev.append(canvas);
    const player = createSpin(canvas, () => window.api.spinLoad(spin), group);
    const bad = () => brokenSpins.add(spin);
    player.ready.catch(bad);
    player.broken.catch(bad);
    return { canvas, player };
  });
  const drop = () => made.forEach(({ canvas, player }) => { player.stop(); canvas.remove(); });
  await Promise.race([Promise.allSettled(made.map((m) => m.player.ready)), new Promise((r) => setTimeout(r, 1000))]);
  if (spins.some((spin) => brokenSpins.has(spin))) { drop(); return brokenSpins.has(spins[0]) ? null : prepareSpin(device); } // 只有盒子壞掉就單放耳機
  const players = made.map((m) => m.player);
  return { canvases: made.map((m) => m.canvas), drop, player: {
    play: () => players.forEach((p) => p.play()),
    stop: () => players.forEach((p) => p.stop()),
    done: Promise.all(players.map((p) => p.done)),
    broken: Promise.race(players.map((p) => p.broken)),
    stats: players[0].stats,
    get ended() { return players.every((p) => p.ended); },
  } };
}

function render(device, ready) {
  if (!device) return;
  const low = device.alert === "low";
  notch.classList.toggle("low", low);
  $("name").textContent = device.name;
  const charging = device.charging === true;
  $("sub").textContent = device.preview ? "通知預覽" : low ? "電量偏低，記得充電" : charging ? "充電中" : (device.joined || "") + "已連線";
  // 同一次通知的電量更新沿用現有圖稿，避免反覆建立 SVG、重播入場動畫。
  const dev = $("dev");
  document.body.classList.toggle("card", device.shape === "card");
  const { key, drawn } = artFor(device);
  const pic = key ? "" : device.pic;
  const art = key || pic || drawn();
  if (ready || dev.dataset.deviceId !== String(device.id) || dev.currentArt !== art) {
    dev.dataset.deviceId = String(device.id);
    dev.currentArt = art;
    stopSpin();
    if (key && ready) {
      ready.canvases.forEach((c) => { c.style.cssText = ""; });
      dev.replaceChildren(...ready.canvases);
      const mine = curSpin = ready.player;
      mine.broken.catch(() => { // 播到一半壞掉就用畫的
        if (curSpin !== mine) return;
        stopSpin();
        dev.innerHTML = dev.currentArt = drawn();
      });
    } else {
      dev.innerHTML = pic ? `<img class="art" alt="">` : key ? drawn() : art;
      if (pic) dev.firstChild.src = art;
    }
  }
  const glass = device.theme === "glass" || device.theme === "smoke";
  const body = document.body;
  body.classList.toggle("light", device.theme === "light");
  body.classList.toggle("glass", glass);
  body.classList.toggle("smoke", device.theme === "smoke");
  if (glass) body.style.setProperty("--t", String(Math.max(0, Math.min(100, device.tint ?? 30)) / 100));
  setGlass(glass && device.glass ? { ...device.glass, tint: device.tint } : null);
  // 充電中：圓環一定是綠色，中間一個閃電
  const bolt = `<svg class="bolt" viewBox="0 0 12 18"><path d="M7.2 0 0 10.2h4.6L3.6 18 12 7.2H7.1z"/></svg>`;
  const C = 2 * Math.PI * 11.4;
  const ring = ([mark, value, charging]) => `<span class="ring ${charging ? "charging" : value != null && value <= 20 ? "low" : ""}"><svg class="r" viewBox="0 0 26 26"><circle class="track" cx="13" cy="13" r="11.4"/><circle class="fill" cx="13" cy="13" r="11.4" stroke-dasharray="${C.toFixed(2)}" stroke-dashoffset="${C.toFixed(2)}"/></svg>${charging ? bolt : ""}</span><i>${mark}${value == null ? "—" : value + "%"}</i>`;
  const levels = ringsFor(device);
  $("batt").className = device.shape === "card" && isLevel(device.box) ? "batt with-box" : "batt";
  $("batt").innerHTML = levels.map((level) => `<span class="lv">${ring(level)}</span>`).join("");
  return () => {
    $("batt").querySelectorAll(".fill").forEach((f, i) => {
      const value = levels[i]?.[1] ?? 0;
      f.style.strokeDashoffset = String(C * (1 - Math.max(0, Math.min(100, value)) / 100));
    });
  };
}

// 透明：通知後面放一塊模糊的桌布（跟小組件的玻璃一樣）；桌布那一塊很亮就換黑字
let glassKey = "";
function setGlass(g) {
  const el = $("glass");
  const key = g ? JSON.stringify({ ...g, url: g.id ? "" : g.url }) : ""; // 截圖有編號就用編號比，不用比整張圖
  if (key === glassKey && g) return;
  document.body.classList.toggle("no-wall", !g);
  glassKey = key;
  el.style.cssText = "";
  el.replaceChildren();
  document.body.classList.remove("glass-light", "mixed");
  if (!g) return;
  // 位置是對整個通知視窗算的，換成對瀏海本身（瀏海在視窗裡置中、貼著上緣）
  const ox = notch.offsetLeft, oy = notch.offsetTop;
  if (g.color) {
    el.style.background = g.color;
    lumOf(null, g.color);
    return;
  }
  el.style.backgroundImage = `url("${g.url}")`;
  el.style.backgroundRepeat = g.tile ? "repeat" : "no-repeat";
  el.style.backgroundSize = `${g.w}px ${g.h}px`;
  el.style.backgroundPosition = `${g.x - ox + GLASS_BLEED}px ${g.y - oy + GLASS_BLEED}px`;
  const img = new Image();
  img.onerror = () => {
    if (glassKey === key) document.body.classList.add("no-wall");
  };
  img.onload = () => {
    if (glassKey !== key) return;
    if (!g.tile) bakeGlass(el, img, g.x - ox + GLASS_BLEED, g.y - oy + GLASS_BLEED, g.w, g.h);
    // 量瀏海後面那一塊的平均亮度
    const c = document.createElement("canvas");
    c.width = 40; c.height = 8;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    const sx = (ox - g.x) / g.w * img.width, sy = (oy - g.y) / g.h * img.height;
    const sw = notch.offsetWidth / g.w * img.width, sh = notch.offsetHeight / g.h * img.height;
    try { ctx.drawImage(img, Math.max(0, sx), Math.max(0, sy), Math.max(1, sw), Math.max(1, sh), 0, 0, 40, 8); } catch { return; }
    lumOf(ctx.getImageData(0, 0, 40, 8).data);
  };
  img.src = g.url;
}
// 模糊先算好畫成一張固定的圖；用 CSS 濾鏡的話，產品在上面轉的時候後面那塊可能每一格都要重算
function bakeGlass(el, img, x, y, w, h) {
  const c = document.createElement("canvas");
  c.width = el.offsetWidth; c.height = el.offsetHeight;
  const ctx = c.getContext("2d");
  if (!ctx) return;
  ctx.filter = getComputedStyle(el).filter;
  ctx.drawImage(img, x, y, w, h);
  c.style.cssText = "display:block;width:100%;height:100%";
  el.replaceChildren(c);
  el.style.backgroundImage = "none";
  el.style.filter = "none";
}
const GLASS_BLEED = 40; // 模糊的那塊比瀏海大一圈，邊緣才不會變淡
function lumOf(data, color) {
  let sum = 0, n = 0, bright = 0, dark = 0;
  if (color) {
    const [r, g, b] = (String(color).match(/\d+/g) || [0, 0, 0]).map(Number);
    sum = 0.2126 * r + 0.7152 * g + 0.0722 * b; n = 1;
  } else {
    // 沿用 40×8 的亮度取樣，跨越高反差背景時增加霧度。
    for (let i = 0; i < data.length; i += 4) {
      const l = .2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2];
      sum += l;
      n++;
      if (l > 180) bright++;
      if (l < 90) dark++;
    }
  }
  document.body.classList.toggle("mixed", Math.min(bright, dark) > n * .08);
  document.body.classList.toggle("glass-light", sum / n > 148);
}

// 打開前先把內容（名稱的中文字型、產品插圖、圓環）準備好、畫好一次，再開始動畫；
// 以前是一邊動畫一邊載字型、畫插圖，前幾格掉格，看起來卡卡的
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
let opening = 0;
async function open(device) {
  const id = ++opening;
  clearTimeout(closeTimer);
  const ready = await prepareSpin(device);
  if (id !== opening) { ready?.drop(); return; } // 準備的時候又來一個新的
  const fillRing = render(device, ready);
  const fontReady = document.fonts.load(`700 15px "Noto Sans TC"`, device.name || "").catch(() => {});
  await Promise.race([fontReady, new Promise((r) => setTimeout(r, 120))]);
  notch.getBoundingClientRect(); // 先排版
  await nextFrame(); await nextFrame();
  if (id !== opening) return;
  notch.classList.add("pill");
  await nextFrame();
  notch.classList.add("open");
  fillRing?.();
  const spin = curSpin;
  if (spin && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    spin.play();
    closeTimer = setTimeout(close, CARD_MS * 2); // 保險：動畫卡住也收得起來
    spin.done.then(() => {
      if (id !== opening || spin !== curSpin || notch.matches(":hover")) return; // 滑鼠停在上面就等它離開
      clearTimeout(closeTimer);
      closeTimer = setTimeout(close, REST_MS);
    });
  } else closeTimer = setTimeout(close, device.shape === "card" ? CARD_MS : SHOW_MS);
}
// 常用的字先載好（第一次跳通知就不用等）
document.fonts.load(`700 15px "Noto Sans TC"`, "已連線充電中電量偏低記得").catch(() => {});

function close() {
  clearTimeout(closeTimer);
  notch.classList.remove("open");
  // 先縮回小瀏海，再收進螢幕上緣，最後告訴主程式把視窗藏起來
  // 收到一半又跳新通知（opening 變了）就都不做，不然會把新的那張當成已經收起來
  const id = opening;
  setTimeout(() => { if (id === opening) notch.classList.remove("pill"); }, 380);
  setTimeout(() => {
    // 收起來後把動畫放掉，不佔記憶體；這段時間又跳新通知就留著
    const dev = $("dev");
    if (id === opening && curSpin) { stopSpin(); dev.innerHTML = ""; dev.currentArt = null; }
  }, 850);
  setTimeout(() => { if (id === opening) window.api.closePopup(); }, 900);
}

window.api.onPopupDevice((d) => (d ? open(d) : null));
window.api.onPopupClose?.(() => notch.classList.contains("pill") && close());

// 滑鼠移到瀏海上時才接收點擊；點一下就收起來；停在上面時不要自動收
notch.addEventListener("mouseenter", () => { window.api.popupMouse(true); clearTimeout(closeTimer); });
notch.addEventListener("mouseleave", () => {
  window.api.popupMouse(false);
  // 還在轉就讓它轉完再收（見 open 裡的 done）
  if (notch.classList.contains("open")) closeTimer = setTimeout(close, curSpin && !curSpin.ended ? CARD_MS * 2 : 1500);
});
notch.addEventListener("click", close);
