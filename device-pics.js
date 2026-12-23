// 使用者自己選的裝置圖片（iPhone、iPad、Apple Watch），代替通知裡畫的插圖
// 縮小後只存在這台電腦的設定資料夾，不會上傳
const fs = require("fs");
const path = require("path");
const { nativeImage } = require("electron");

const MAX = 216; // 通知裡是 54px，留 4 倍給高解析度螢幕

function createDevicePics(dir, kinds) {
  const file = (kind) => path.join(dir, `${kind}.png`);
  const cache = new Map(); // kind → data: 網址，沒有就是 ""
  const get = (kind) => {
    if (!cache.has(kind)) {
      let url = "";
      try { url = `data:image/png;base64,${fs.readFileSync(file(kind)).toString("base64")}`; } catch {}
      cache.set(kind, url);
    }
    return cache.get(kind);
  };
  return {
    get,
    forName(name) {
      const kind = Object.keys(kinds).find((k) => kinds[k].re.test(String(name || "")));
      return kind ? get(kind) : "";
    },
    set(kind, from) {
      if (!Object.hasOwn(kinds, kind)) return false;
      const img = nativeImage.createFromPath(from);
      if (img.isEmpty()) return false; // 不是 PNG／JPG，或檔案壞了
      const { width, height } = img.getSize();
      const k = Math.min(1, MAX / Math.max(width, height));
      const small = k < 1 ? img.resize({ width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)), quality: "best" }) : img;
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file(kind), small.toPNG());
      cache.delete(kind);
      return true;
    },
    clear(kind) {
      if (!Object.hasOwn(kinds, kind)) return;
      fs.rmSync(file(kind), { force: true });
      cache.delete(kind);
    },
  };
}

module.exports = { createDevicePics };
