const $ = (id) => document.getElementById(id);
const notch = $("notch");

const SHOW_MS = 4500; // 打開後停多久
let closeTimer = null;

function render(device) {
  if (!device) return;
  const low = device.alert === "low";
  notch.classList.toggle("low", low);
  $("name").textContent = device.name; // 直接用 Windows 裡的名稱
  const charging = device.charging === true;
  $("sub").textContent = low ? "電量偏低，記得充電" : charging ? "充電中" : "已連線";
  // 白色立體產品插圖（重新放進去，入場動畫才會每次都播）
  $("dev").innerHTML = deviceArtFor(device.name, deviceType(device.name, device.cod));
  // 跟著小組件的背景：淺色＝白底黑字，其他＝黑底白字
  document.body.classList.toggle("light", device.theme === "light");
  const b = device.battery;
  // 充電中：圓環一定是綠色，中間一個閃電
  const bolt = charging ? `<svg class="bolt" viewBox="0 0 12 18"><path d="M7.2 0 0 10.2h4.6L3.6 18 12 7.2H7.1z"/></svg>` : "";
  const C = 2 * Math.PI * 11.4;
  $("batt").innerHTML = b == null ? "" : `<span class="ring ${charging ? "charging" : b <= 20 ? "low" : ""}"><svg class="r" viewBox="0 0 26 26"><circle class="track" cx="13" cy="13" r="11.4"/><circle class="fill" cx="13" cy="13" r="11.4" stroke-dasharray="${C.toFixed(2)}" stroke-dashoffset="${C.toFixed(2)}"/></svg>${bolt}</span>${b}%`;
  return () => { const f = $("batt").querySelector(".fill"); if (f) f.style.strokeDashoffset = String(C * (1 - Math.max(0, Math.min(100, b)) / 100)); };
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
