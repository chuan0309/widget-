// 公車到站（臺北市公車動態網 pda5284.gov.taipei 的 StopLocationDyna）
// 這個網站會擋不像瀏覽器的連線，所以要帶瀏覽器的 User-Agent。

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const BASE = "https://pda5284.gov.taipei/MQS/StopLocationDyna?stoplocationid=";

// 要看的站牌：sid 是那一路車、那個方向在這個站的站牌代號（同一個站名，對面那側是另一個 slid）
const STOPS = [
  {
    id: "school", label: "上課", name: "財政園區",
    routes: [
      { name: "棕6", to: "捷運動物園站", slid: 1000807, sid: 17673 },
      { name: "253", to: "景美女中", slid: 1000807, sid: 59556 },
      { name: "251區", to: "深坑", slid: 1000807, sid: 18036 },
      { name: "251", to: "深坑", slid: 1000807, sid: 17381 },
      { name: "671", to: "臺北車站", slid: 1000808, sid: 57733 },
    ],
  },
];

const TTE = { "0": "進站中", "": "未發車", "-1": "未發車", "-2": "交管不停", "-3": "末班已過", "-4": "今日未營運" };
const decode = (s) => String(s ?? "").replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)));

// 一筆 n1（"N1,站牌,路線,發車時間,…,秒數,…"）→ { sec, text }，跟公車動態網自己的顯示方式一樣
function estimate(n1) {
  const f = decode(n1).split(",");
  const raw = f[7] ?? "";
  const sec = parseInt(raw, 10);
  let text, soon = false;
  if (Object.hasOwn(TTE, raw)) text = TTE[raw];
  else if (sec > 0 && sec < 180) { text = "將到站"; soon = true; }
  else text = `${Math.floor(sec / 60)} 分`;
  if (raw === "0") soon = true;
  // 還沒發車、但有排定的發車時間
  if (f[3]?.includes(":") && (raw === "-1" || sec > 5940)) text = `${f[3]} 發車`;
  // 排序用：有分鐘數的照秒數，其他（未發車、末班已過）排後面
  const order = Number.isFinite(sec) && sec >= 0 && !text.endsWith("發車") ? sec : 1e9;
  return { stop: Number(f[1]), sec: Number.isFinite(sec) && sec >= 0 ? sec : null, text, soon, order };
}

function createBus(net, log = () => {}) {
  async function get(slid) {
    const r = await net.fetch(BASE + slid, { headers: { "User-Agent": UA, Accept: "application/json,text/plain,*/*", Referer: `https://pda5284.gov.taipei/MQS/stoplocation.jsp?slid=${slid}` } });
    if (!r.ok) throw new Error(`公車動態網回應 ${r.status}`);
    const j = JSON.parse(await r.text());
    if (!Array.isArray(j.Stop)) throw new Error("公車動態網的資料格式跟預期的不一樣");
    return j.Stop;
  }

  async function arrivals(stopId) {
    const st = STOPS.find((s) => s.id === stopId) || STOPS[0];
    const slids = [...new Set(st.routes.map((r) => r.slid))];
    const lists = await Promise.all(slids.map(get));
    const bySid = new Map();
    for (const x of lists.flat()) if (x?.n1) { const e = estimate(x.n1); bySid.set(e.stop, e); }
    const rows = st.routes.map((r) => {
      const e = bySid.get(r.sid);
      return { name: r.name, to: r.to, ...(e || { sec: null, text: "沒有資料", soon: false, order: 2e9 }) };
    }).sort((a, b) => a.order - b.order);
    return { id: st.id, label: st.label, name: st.name, rows, at: Date.now() };
  }

  return {
    stops: () => STOPS.map(({ id, label, name }) => ({ id, label, name })),
    async arrivals(stopId) {
      try { return await arrivals(stopId); } catch (e) { log("bus", e.message); return { error: e.message }; }
    },
  };
}

module.exports = { createBus, estimate, STOPS };
