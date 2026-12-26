// 判斷裝置類型：先看名稱（比較準），認不出來再看藍牙「裝置類別碼」（Class of Device）
const DEVICE_RULES = [
  ["inzonecase", /inzone[ -]*buds.*(?:充電盒|case)/i],
  ["budscase", /充電盒|充電倉|charging[ -]?case|(?:airpods|buds).*\bcase\b/i],
  ["inzone", /inzone[ -]*buds|wf[ -]?g700n/i],
  ["headphones", /airpods[ -]?max|inzone h\d|inzone(?! buds)|wh-\d|headphone|headset|耳罩|頭戴|qc ?\d+|quietcomfort(?!.*earbuds)|arctis|cloud (ii|alpha|flight)|blackshark|kraken/i],
  ["buds", /buds|airpods|pods|earbud|wf-\d|wf-1000|linkbuds|freebuds|liberty|tws|ear ?\(|nothing ear|耳機/i],
  ["gamepad", /ps5|controller|gamepad|xbox|dualsense|dualshock|joy-?con|8bitdo|手把/i],
  ["mouse", /mouse|mx[ -]?(master|anywhere|ergo|vertical)|trackball|deathadder|viper|basilisk|pebble(?!.*keyboard)|g\s?pro(?!.*keyboard)|\blift\b|滑鼠/i],
  ["keyboard", /keyboard|keys|鍵盤|k\d{3}\b|mx mechanical|nuphy|air\s?(60|75|96)|halo\s?(65|75|96)|keychron|hhkb|happy hacking|lofree|akko|ducky|blackwidow|magic keyboard/i],
  ["speaker", /speaker|soundlink|soundcore|homepod|jbl.*(?:flip|charge|xtreme)|boom|flip \d|charge \d|srs-|喇叭|音箱/i],
  ["laptop", /macbook|laptop|notebook|筆電|筆記型電腦/i],
  ["pc", /imac|mac mini|mac studio|desktop|桌上型電腦/i],
  ["phone", /iphone|phone|galaxy (s|z|a)\d|pixel \d|手機/i],
  ["tablet", /ipad|tablet|galaxy tab|平板/i],
  ["watch", /watch|band|手錶/i],
];

function typeFromClassOfDevice(cod) {
  if (!cod) return null;
  const major = (cod >> 8) & 0x1f;
  const minor = (cod >> 2) & 0x3f;
  if (major === 1) return minor === 3 ? "laptop" : minor === 7 ? "tablet" : "pc";
  if (major === 2) return "phone";
  if (major === 4) return minor === 5 ? "speaker" : "headphones"; // 5 = 喇叭，其他多半是耳機
  if (major === 5) {
    const kind = (cod >> 6) & 0x3; // 1 鍵盤、2 滑鼠、3 鍵盤＋滑鼠
    if ((cod >> 2 & 0xf) === 1 || (cod >> 2 & 0xf) === 2) return "gamepad";
    if (kind === 2) return "mouse";
    if (kind === 1 || kind === 3) return "keyboard";
  }
  if (major === 7) return "watch";
  return null;
}

function deviceType(name = "", cod = null) {
  for (const [type, re] of DEVICE_RULES) if (re.test(name)) return type;
  return typeFromClassOfDevice(cod) || "other";
}

// 通知和電量小組件使用不同清單。捷徑只會傳 iPhone / iPad，顯示名稱依使用者指定。
const NOTIFICATION_MODELS = {
  ps5: "DualSense Wireless Controller",
  inzone: "INZONE Buds",
  keyboard: "NuPhy Air60 V2-3",
  mouse: "MX Master 3S M",
  iphone: "iPhone 16 Pro",
  ipad: "iPad Air",
};
function notificationKind({ name = "", cod }) {
  if (/watch|手錶|air[ -]?pods/i.test(name)) return null;
  const type = deviceType(name, cod);
  if (type === "inzone" || type === "keyboard" || type === "mouse") return type;
  if (type === "gamepad" && /dualsense|ps5/i.test(name)) return "ps5";
  if (type === "phone" && /iphone/i.test(name)) {
    if (/iphone\s*16\s*pro\b(?!\s*max)/i.test(name)) return "iphone";
    if (!/iphone\s*(?:\d|se\b|x[rs]?\b)/i.test(name)) return "iphone"; // 捷徑與未標明型號的配對名稱
  }
  if (type === "tablet" && /ipad/i.test(name) && !/ipad\s*(?:pro|mini|\d)/i.test(name)) return "ipad";
  return null;
}
function notificationName(device) {
  const kind = notificationKind(device);
  return kind === "iphone" || kind === "ipad" ? NOTIFICATION_MODELS[kind] : device.name;
}
if (typeof module !== "undefined") module.exports = { notificationKind, notificationName, NOTIFICATION_MODELS };

// 裝置圖示：照 Mac「電池」小工具重畫的 Apple 風格（24×24，自己畫的，不是 Apple 的檔案）
// 有螢幕的裝置是「外框＋淡淡的螢幕」雙色：外框挖空，螢幕再用半透明補回去，
// 這樣不管底色是白、黑、藍，看起來都是雙色
const rr = (x, y, w, h, r) => `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}z`;
const circ = (cx, cy, r) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
const hollow = (outer, inner) => `<path fill-rule="evenodd" d="${outer}${inner}"/><path class="scr" d="${inner}"/>`;
// 兩排錯開的鍵帽只產生一次，和空白鍵一起從鍵盤外框挖空。
const keycaps = [0, 1].map(row => Array.from({ length: 6 - row }, (_, i) =>
  rr(3.58 + row * 1.5 + i * 3.01, 8.14 + row * 2.92, 1.78, 1.8, .32)).join("")).join("");
const DEV_ICONS = {
  laptop: hollow(rr(3.5, 4.6, 17, 11.1, 1.7), rr(5, 6.1, 14, 8.2, 0.4)) + `<path d="M1.2 16.6h21.6v.6c0 1-.8 1.8-1.8 1.8H3c-1 0-1.8-.8-1.8-1.8z"/>`,
  pc: hollow(rr(1.8, 3, 20.4, 13.6, 1.8), rr(3.2, 4.4, 17.6, 10.8, 0.6)) + `<path d="M10 16.6h4l.6 3.4h2v1.4H7.4V20h2z"/>`,
  phone: hollow(rr(5.96, 2, 12.08, 20, 2.35), rr(7.43, 3.45, 9.14, 17.1, 1.08)) +
    `<path d="${rr(10.21, 4.18, 3.58, 1.27, .63)}${rr(9.6, 18.94, 4.8, .83, .415)}"/>`,
  tablet: hollow(rr(4.5, 1.8, 15, 20.4, 2), rr(5.8, 3.1, 12.4, 17.8, .8)) +
    `<path d="${rr(9, 19.45, 6, .72, .36)}"/>`,
  watch: `<path d="M6.8 5.9Q8 5 8.4 3.1Q8.6 2 9.7 2h4.6q1.1 0 1.3 1.1Q16 5 17.2 5.9ZM6.8 18.1Q8 19 8.4 20.9Q8.6 22 9.7 22h4.6q1.1 0 1.3-1.1Q16 19 17.2 18.1Z"/>` +
    hollow(rr(5.7, 4.7, 12.6, 14.6, 3.6), rr(7.1, 6.1, 9.8, 11.8, 2.2)) + `<rect x="18" y="8.4" width="1.4" height="3.1" rx=".7"/>`,
  keyboard: `<path fill-rule="evenodd" d="${rr(1.35, 6.03, 21.3, 11.94, 2.28)}${keycaps}${rr(6.95, 14.01, 10.1, 1.84, .48)}"/>`,
  mouse: `<path fill-rule="evenodd" d="M12 2.2C8.16 2.2 6.37 4.95 6.24 8.9L6.2 14.39C6.2 19.35 8.67 21.8 12 21.8S17.8 19.35 17.8 14.39L17.76 8.9C17.63 4.95 15.84 2.2 12 2.2Z${rr(11.28, 3.66, 1.44, 5.16, .72)}"/>`,
  gamepad: `<path fill-rule="evenodd" d="M7.04 5.3C9.1 5.3 9.66 5.8 12 5.8S14.9 5.3 16.96 5.3C20.36 5.3 21.72 8.12 22.5 12.1C23.31 16.16 23.12 19.2 20.61 19.2C18.7 19.2 17.54 16.76 16.46 15.91C15.85 15.43 14.4 15.55 12 15.55S8.15 15.43 7.54 15.91C6.46 16.76 5.3 19.2 3.39 19.2C.88 19.2.69 16.16 1.5 12.1C2.28 8.12 3.64 5.3 7.04 5.3ZM6.1 8.05h1.68v1.73h1.73v1.68H7.78v1.73H6.1v-1.73H4.37V9.78H6.1Z${circ(17.05, 8.53, .97)}${circ(17.05, 12.71, .97)}${circ(14.96, 10.62, .97)}${circ(19.14, 10.62, .97)}"/>`,
  // 照 WF-G700N 充電盒的正面：上蓋、下盒中間透空，開口下面有扣手的凹槽和一顆指示燈
  inzonecase: `<path fill-rule="evenodd" d="M1.4 10.4V9.6Q1.4 4.9 6.1 4.9H17.9Q22.6 4.9 22.6 9.6V10.4ZM1.4 11.3H6.5L6.9 11.9Q7.2 12.3 7.8 12.3H16.2Q16.8 12.3 17.1 11.9L17.5 11.3H22.6V14.4Q22.6 19.1 17.9 19.1H6.1Q1.4 19.1 1.4 14.4Z${rr(11.1, 14.1, 1.8, 1.1, .55)}"/>`,
  // 正面看：直立的膠囊外殼＋觸控面板（跟手機一樣雙色），內側露出耳塞；斜著畫會像拖鞋
  inzone: ["", "translate(24 0) scale(-1 1)"].map(transform => `<g transform="${transform}">
    ${hollow(rr(1.1, 3.2, 7.1, 17.6, 3.55), rr(2.55, 7.9, 4.2, 11.4, 2.1))}<path d="M9.1 6c1.6.2 2.5 1.5 2.5 3.5s-.9 3.3-2.5 3.5z"/>
    </g>`).join(""),
  buds: ["", "translate(24 0) scale(-1 1)"].map((transform) => `<g transform="${transform}">
    <path fill-rule="evenodd" d="M3 5.9C5 2.9 10.7 2.3 11.4 6.2C12 9.2 9.4 11.9 7.1 12.3C8.8 9.5 6.6 5.9 3 5.9Z${circ(8.95,6.3,.86)}"/>
    <path d="M4.9 13.7Q6.5 14 8.2 13.1V20Q8.2 21 7.1 21H6Q4.9 21 4.9 20Z"/>
    <path opacity=".55" transform="rotate(-36 3.8 10.3)" fill-rule="evenodd" d="M.8 10.3a3 3.6 0 1 0 6 0a3 3.6 0 1 0-6 0M2.9 10.3a.9 1.4 0 1 0 1.8 0a.9 1.4 0 1 0-1.8 0"/>
  </g>`).join(""),
  budscase: `<path d="M1.3 9.1Q1.3 3.8 7 3.8H17Q22.7 3.8 22.7 9.1H16.9Q16.6 8.4 15.6 8.4H8.4Q7.4 8.4 7.1 9.1ZM1.3 10H7.1Q7.5 10.7 8.4 10.7H15.6Q16.5 10.7 16.9 10H22.7V14.6Q22.7 20.2 17 20.2H7Q1.3 20.2 1.3 14.6Z"/>`,
  headphones: `<path d="M12 2.6c-5.1 0-9.2 4-9.2 9.1v2.4h2V11.7c0-4 3.2-7.1 7.2-7.1s7.2 3.1 7.2 7.1v2.4h2v-2.4c0-5.1-4.1-9.1-9.2-9.1z"/><rect x="2.2" y="12.4" width="5.6" height="9" rx="2.2"/><rect x="16.2" y="12.4" width="5.6" height="9" rx="2.2"/>`,
  speaker: hollow(`M12 2.2c3.7 0 6.6 1.4 6.6 3.4v12.8c0 2-2.9 3.4-6.6 3.4s-6.6-1.4-6.6-3.4V5.6c0-2 2.9-3.4 6.6-3.4z`, `M6.8 5.6a5.2 2 0 1 0 10.4 0a5.2 2 0 1 0 -10.4 0z`),
};
function deviceIcon(type) {
  const p = DEV_ICONS[type];
  // 沒有重畫的種類（例如「其他」）還是用 Material Symbols
  return p ? `<svg class="ms dev" viewBox="0 0 24 24" aria-hidden="true">${p}</svg>` : icon(type);
}

// 家庭小組件的圖示：可以自己選（圖在 home-icons.js）；沒選就照名稱挑（舒睡→月亮、春花→花、銀河→星星、極光→波浪…）
// iPhone 沒有、但以前就能選的，排在最後面
const HOME_ICON_EXTRA = [["star", "星星"], ["flower", "花"], ["wave", "極光"], ["ac", "冷氣"]];
// 舊名稱對到新圖，以前選好的不用重選
const HOME_ICON_ALIAS = { scene: "hk_sparkles", moon: "hk_moonstars", sun: "hk_sunmax", drop: "hk_water", fire: "hk_flame", heart: "hk_love", bed: "hk_bed", book: "hk_bookopen", film: "hk_movie", bulb: "hk_lightbulb", fan: "hk_fan", snow: "hk_snowflake", home: "hk_house", schedule: "hk_clock" };
const isPhotoIcon = (v) => String(v).startsWith("data:image/");
// 存的是「圖示」或「圖示.顏色」（例如 hk_sunmax.yellow；auto.yellow = 自動挑圖、只指定顏色），或使用者自己的照片（data:image/...）
function parseHomeIcon(v) {
  if (isPhotoIcon(v)) return { name: v, color: "" };
  const [name, color = ""] = String(v || "").split(".");
  return { name: name === "auto" ? "" : HOME_ICON_ALIAS[name] || name, color: HOME_COLORS[color] ? color : "" };
}
function homeIconHTML(name) {
  if (isPhotoIcon(name)) return `<img class="hm-photo" src="${name}" alt="" />`;
  const it = HOME_ICONS[HOME_ICON_ALIAS[name] || name];
  return it ? `<svg class="ms" viewBox="${it[1]}" aria-hidden="true">${it[2]}</svg>` : icon(name);
}
function homeAutoIcon(it) {
  if (it.kind === "room") return "home";
  if (it.kind === "light" || it.kind === "off") return "bulb";
  if (it.kind === "ac") return "ac";
  if (it.kind === "fan") return "fan";
  if (it.kind === "switch") return "bulb";
  const n = String(it.name || "");
  if (/睡|夜|晚|月|sleep|night|moon|relax|放鬆/i.test(n)) return "moon";
  if (/花|春|櫻|flower|blossom|spring/i.test(n)) return "flower";
  if (/銀河|星|galaxy|star/i.test(n)) return "star";
  if (/極光|aurora|海|浪|漂|ocean|wave/i.test(n)) return "wave";
  if (/日|陽|晨|黃金|sun|energize|活力/i.test(n)) return "sun";
  if (/愛|心|love|romance/i.test(n)) return "heart";
  return it.smart ? "schedule" : "scene";
}
const homeIconName = (it, icons) => parseHomeIcon(icons?.[it.id]).name || homeAutoIcon(it);
const homeIconColor = (it, icons) => HOME_COLORS[parseHomeIcon(icons?.[it.id]).color]?.[1] || "";
