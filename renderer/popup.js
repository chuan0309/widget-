const $ = (id) => document.getElementById(id);
const notch = $("notch");

const SHOW_MS = 4500; // 打開後停多久
let closeTimer = null;

function render(device) {
  if (!device) return;
  const low = device.alert === "low";
  notch.classList.toggle("low", low);
  $("name").textContent = device.name;
  const charging = device.charging === true;
  const sides = [["左", device.left], ["右", device.right]].filter(([, n]) => Number.isInteger(n) && n >= 0 && n <= 100);
  $("sub").textContent = device.preview ? "通知預覽" : low ? "電量偏低，記得充電" : charging ? "充電中" : (device.joined || "") + "已連線";
  // 同一次通知的電量更新沿用現有圖稿，避免反覆建立 SVG、重播入場動畫。
  const dev = $("dev");
  const artwork = sides.length === 1 ? (device.left != null ? "inzoneLeft" : "inzoneRight") : device.artwork;
  const art = device.pic || deviceArtFor(device.name, deviceType(device.name, device.cod), artwork);
  if (dev.dataset.deviceId !== String(device.id) || dev.currentArt !== art) {
    dev.dataset.deviceId = String(device.id);
    dev.currentArt = art;
    dev.innerHTML = device.pic ? `<img class="art" alt="">` : art;
    if (device.pic) dev.firstChild.src = device.pic;
  }
  const glass = device.theme === "glass" || device.theme === "smoke";
  const body = document.body;
  body.classList.toggle("light", device.theme === "light");
  body.classList.toggle("glass", glass);
  body.classList.toggle("smoke", device.theme === "smoke");
  if (glass) body.style.setProperty("--t", String(Math.max(0, Math.min(100, device.tint ?? 30)) / 100));
  setGlass(glass ? device.glass : null);
  const b = device.battery;
  // 充電中：圓環一定是綠色，中間一個閃電
  const bolt = charging ? `<svg class="bolt" viewBox="0 0 12 18"><path d="M7.2 0 0 10.2h4.6L3.6 18 12 7.2H7.1z"/></svg>` : "";
  const C = 2 * Math.PI * 11.4;
  const ring = (label, value) => `<span class="ring ${charging ? "charging" : value <= 20 ? "low" : ""}"><svg class="r" viewBox="0 0 26 26"><circle class="track" cx="13" cy="13" r="11.4"/><circle class="fill" cx="13" cy="13" r="11.4" stroke-dasharray="${C.toFixed(2)}" stroke-dashoffset="${C.toFixed(2)}"/></svg>${bolt}${label ? `<small>${label}</small>` : ""}</span>${value}%`;
  const levels = sides.length ? sides : b == null ? [] : [["", b]];
  $("batt").innerHTML = levels.map(([label, value]) => ring(label, value)).join("");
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
  const fillRing = render(device);
  const fontReady = document.fonts.load(`700 15px "Noto Sans TC"`, device.name || "").catch(() => {});
  await Promise.race([fontReady, new Promise((r) => setTimeout(r, 120))]);
  notch.getBoundingClientRect(); // 先排版
  await nextFrame(); await nextFrame();
  if (id !== opening) return;
  notch.classList.add("pill");
  await nextFrame();
  notch.classList.add("open");
  fillRing?.();
  closeTimer = setTimeout(close, SHOW_MS);
}
// 常用的字先載好（第一次跳通知就不用等）
document.fonts.load(`700 15px "Noto Sans TC"`, "已連線充電中電量偏低記得").catch(() => {});

function close() {
  clearTimeout(closeTimer);
  notch.classList.remove("open");
  // 先縮回小瀏海，再收進螢幕上緣，最後告訴主程式把視窗藏起來
  setTimeout(() => notch.classList.remove("pill"), 380);
  setTimeout(() => window.api.closePopup(), 900);
}

window.api.onPopupDevice((d) => (d ? open(d) : null));
window.api.onPopupClose?.(() => notch.classList.contains("pill") && close());

// 滑鼠移到瀏海上時才接收點擊；點一下就收起來；停在上面時不要自動收
notch.addEventListener("mouseenter", () => { window.api.popupMouse(true); clearTimeout(closeTimer); });
notch.addEventListener("mouseleave", () => {
  window.api.popupMouse(false);
  if (notch.classList.contains("open")) closeTimer = setTimeout(close, 1500);
});
notch.addEventListener("click", close);
