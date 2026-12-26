// Philips Hue：直接在家裡網路跟 Hue Bridge 溝通（不經過雲端、不用帳號）
// - 配對：按一下 Bridge 上的大按鈕，程式在 30 秒內向 Bridge 要一組「應用程式金鑰」，用 Windows 加密存起來
// - 用 Hue 的本機 API（https://Bridge位址/api/金鑰/...）讀燈、房間、開關燈；連線和憑證檢查在 hue-bridge.js
// - 找 Bridge：先問 Hue 官方的 discovery.meethue.com（只會回傳你家網路上 Bridge 的內部 IP），找不到可以手動輸入 IP

const { net } = require("electron");
const { seal, unseal } = require("./login");
const { createBridge } = require("./hue-bridge");

const PICK_MS = 4000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 只收家裡網路的 IP：金鑰不會送到外面去
const validIp = (ip) => /^(10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))(\.\d{1,3}){2,3}$/.test(ip) && ip.split(".").length === 4 && ip.split(".").every((n) => Number(n) <= 255);

// Hue 的顏色（xy 色座標或色溫 mired）→ CSS rgb，給場景的圓形圖用
function xyToRgb(x, y, bri = 254) {
  const z = 1 - x - y, Y = Math.max(0.35, bri / 254), X = (Y / y) * x, Z = (Y / y) * z;
  let r = X * 1.656492 - Y * 0.354851 - Z * 0.255038;
  let g = -X * 0.707196 + Y * 1.655397 + Z * 0.036152;
  let b = X * 0.051713 - Y * 0.121364 + Z * 1.01153;
  const m = Math.max(r, g, b, 1e-6);
  [r, g, b] = [r, g, b].map((v) => Math.max(0, v / m));
  const gam = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
  return `rgb(${[r, g, b].map((v) => Math.round(gam(v) * 255)).join(",")})`;
}
// CSS 顏色 → Hue 的 xy（Philips 公布的換算：sRGB → 線性 → CIE XYZ → xy）
function hexToXy(hex) {
  const lin = (v) => (v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92);
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255));
  const X = r * 0.664511 + g * 0.154324 + b * 0.162028;
  const Y = r * 0.283881 + g * 0.668433 + b * 0.047685;
  const Z = r * 0.000088 + g * 0.07231 + b * 0.986039;
  const sum = X + Y + Z || 1;
  return [Number((X / sum).toFixed(4)), Number((Y / sum).toFixed(4))];
}
function ctToRgb(ct) {
  const k = 1e6 / ct / 100; // 色溫（百 K）
  const r = k <= 66 ? 255 : 329.7 * (k - 60) ** -0.1332;
  const g = k <= 66 ? 99.47 * Math.log(k) - 161.12 : 288.12 * (k - 60) ** -0.0755;
  const b = k >= 66 ? 255 : k <= 19 ? 0 : 138.52 * Math.log(k - 10) - 305.04;
  return `rgb(${[r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v)))).join(",")})`;
}
function stateColor(st = {}) {
  if (st.on === false) return null;
  if (Array.isArray(st.xy)) return xyToRgb(st.xy[0], st.xy[1], st.bri);
  if (st.ct) return ctToRgb(st.ct);
  return "rgb(255,214,150)";
}

const v2Color = (a = {}) => {
  if (a.on && a.on.on === false) return null;
  if (a.color?.xy) return xyToRgb(a.color.xy.x, a.color.xy.y, Math.round(((a.dimming?.brightness ?? 100) / 100) * 254));
  if (a.color_temperature?.mirek) return ctToRgb(a.color_temperature.mirek);
  return "rgb(255,214,150)";
};

function createHue(settings, saveSettings, log = () => {}) {
  const sceneAuto = new Map(); // 場景 id → Hue App 裡有沒有開「自動播放」（套用時照這個）
  const sceneLights = new Map(); // 場景 id → 它那個房間的 grouped_light（再點一下＝關掉這個房間的燈）
  const sceneColors = new Map(); // 場景 id → { at, colors }（場景很少改，一小時讀一次）
  const sceneRoom = new Map(); // 場景 id → 房間 id
  const picked = new Map(); // 房間 id → { id, at }：剛從小組件點的場景（id 空的＝剛關掉），幾秒內照這個顯示
  const lastGood = new Map(); // 新介面每一種資料上次讀到的 { at, data }：這次沒讀到就先用上次的
  const smartMark = new Map(); // 房間 id → { id, at }：從小組件開的智慧場景（Hue 有時候過一陣子就說它「沒在用」）
  const H = () => (settings.hue ||= { ip: "", key: "", hidden: {}, order: [] });
  const bridge = createBridge({ getPin: () => H().cert || "", setPin: (cert) => { H().cert = cert; saveSettings(); log("hue certificate remembered"); } });
  const paired = () => !!(H().ip && unseal(H().key));
  // 舊介面（/api/金鑰/…）
  const v1 = async (path, method, body) => (await bridge.request(H().ip, `/api/${unseal(H().key)}/${path}`, { method, body })).data;
  // 新介面（CLIP v2）：智慧場景（自然光…）、哪個場景正在用，都只有這裡拿得到
  async function v2(path, method, body) {
    const r = await bridge.request(H().ip, `/clip/v2/resource/${path}`, { method, body, key: unseal(H().key) });
    if (r.status === 404) throw new Error("no v2");
    return r.data;
  }
  const failed = (e) => {
    log("hue request failed", e.code || e.message);
    return { error: e.bridgeChanged ? e.message : e.busy ? "Hue 太忙，請再按一次" : "連不到 Hue Bridge" };
  };
  // 讀一種新介面的資料。沒讀到不能當成「沒有」：少了燈的開關狀態，所有場景都會變成暗的
  async function resource(type, keep = 0) {
    const old = lastGood.get(type);
    if (old && Date.now() - old.at < keep) return old.data;
    try {
      const d = await v2(type);
      if (!Array.isArray(d?.data)) throw new Error("no data");
      lastGood.set(type, { at: Date.now(), data: d });
      return d;
    } catch (e) {
      if (e.bridgeChanged) throw e;
      if (old) { log("hue read kept", type, e.code || e.message); stale = true; return old.data; }
      if (type === "scene" || e.message !== "no v2") throw e;
      return { data: [] }; // 比較舊的 Bridge 沒有智慧場景
    }
  }
  // 送出一個指令 → { ok } 或 { error }（兩種介面回報錯誤的格式不一樣）
  async function act(send) {
    touch();
    try {
      const r = await send();
      touch();
      const error = Array.isArray(r) ? r.find((x) => x.error)?.error.description : r?.errors?.[0]?.description;
      if (error) log("hue error", error);
      return error ? { error } : { ok: true };
    } catch (e) { return failed(e); }
  }
  // 事件連線通的時候，有人動燈 Bridge 會馬上說；沒說就代表沒變，定時讀取直接用上次的（最多 60 秒）
  let live = false, fresh = null, changes = 0, stale = false, lastItems = null;
  const touch = () => { changes++; fresh = null; };
  const forget = () => { for (const m of [lastGood, picked, smartMark]) m.clear(); lastItems = null; }; // 換 Bridge：舊的都不能用

  async function discover() {
    try {
      const list = await (await net.fetch("https://discovery.meethue.com/", { signal: AbortSignal.timeout(5000) })).json();
      return (Array.isArray(list) ? list : []).map((b) => ({ id: String(b.id || ""), ip: String(b.internalipaddress || "") })).filter((b) => validIp(b.ip));
    } catch (e) {
      log("hue discover failed", e.message);
      return [];
    }
  }

  // 使用者按了 Bridge 的大按鈕之後，30 秒內都可以要到金鑰
  async function pair(ip) {
    if (!validIp(ip)) return { error: "IP 格式不對（像 192.168.1.20 這樣）" };
    const found = { cert: "" }; // 配對成功才把這台的憑證存起來
    const candidate = createBridge({ getPin: () => found.cert, setPin: (cert) => { found.cert = cert; } });
    const until = Date.now() + 30000;
    let lastErr = "";
    while (Date.now() < until) {
      try {
        const r = (await candidate.request(ip, "/api", { method: "POST", body: { devicetype: "glass_widgets#windows" } })).data;
        const ok = r?.[0]?.success?.username;
        if (ok) {
          candidate.close();
          stopWatch();
          bridge.close(); // 舊 Bridge 的連線不要留著用
          Object.assign(H(), { ip, key: seal(ok), cert: found.cert });
          forget();
          touch();
          saveSettings();
          log("hue paired", ip);
          return { ok: true };
        }
        lastErr = r?.[0]?.error?.type === 101 ? "還沒按 Bridge 上的按鈕" : (r?.[0]?.error?.description || "Bridge 沒有回應");
      } catch (e) {
        lastErr = "連不到這個 IP 的 Bridge（電腦和 Bridge 要在同一個網路）";
      }
      await sleep(2000);
    }
    candidate.close();
    return { error: lastErr || "逾時" };
  }

  function unpair() {
    stopWatch();
    bridge.close();
    Object.assign(H(), { ip: "", key: "", cert: "" });
    forget();
    touch();
    saveSettings();
  }

  // 新介面的場景＋智慧場景；Bridge 太舊沒有新介面時回傳 null，改用舊介面的場景
  async function scenesV2() {
    try {
      const [sc, smart, rooms, zones, gls] = await Promise.all([
        resource("scene"), resource("smart_scene"), resource("room", 60000), resource("zone", 60000), resource("grouped_light")]);
      const names = new Map([...(rooms.data || []), ...(zones.data || [])].map((r) => [r.id, r.metadata?.name || ""]));
      const groupLight = new Map([...(rooms.data || []), ...(zones.data || [])].map((r) => [r.id, (r.services || []).find((x) => x.rtype === "grouped_light")?.rid]));
      const colorsOf = (scene) => {
        const fromActions = (scene.actions || []).map((x) => v2Color(x.action));
        const fromPalette = [...(scene.palette?.color || []).map((c) => v2Color({ color: c.color, dimming: c.dimming })),
          ...(scene.palette?.color_temperature || []).map((c) => v2Color({ color_temperature: c.color_temperature }))];
        return [...new Set([...fromPalette, ...fromActions].filter(Boolean))].slice(0, 3);
      };
      const byId = new Map(sc.data.map((x) => [x.id, x]));
      const items = [];
      // 場景「亮著」怎麼判斷：Hue 只要燈有一點點變動（動態場景換色、亮度微調、自然光換時段）就會說場景「沒在用」，
      // 小組件那格就會突然暗掉。改成像 iPhone 家庭：那個房間的燈還開著，而且最後套用的是這個場景，就算亮著
      const glOn = new Map((gls.data || []).map((g) => [g.id, !!g.on?.on]));
      const roomOn = (g) => glOn.get(groupLight.get(g?.rid)) === true;
      const recallAt = (x) => Date.parse(x.status?.last_recall || "") || 0;
      const latest = new Map(); // 房間 → 最後套用的一般場景
      for (const x of sc.data) {
        const g = x.group?.rid, cur = latest.get(g);
        if (g && recallAt(x) && (!cur || recallAt(x) > recallAt(cur))) latest.set(g, x);
      }
      const smartTargets = (z) => new Set((z.week_timeslots || []).flatMap((w) => (w.timeslots || []).map((t) => t.target?.rid)).filter(Boolean));
      // 每個房間現在是哪個智慧場景在跑
      const smartNow = new Map();
      for (const z of smart.data || []) {
        const g = z.group?.rid;
        if (!roomOn(z.group)) continue;
        const mark = smartMark.get(g);
        const last = latest.get(g);
        // 最後套用的是它某個時段的場景（智慧場景自己換時段時會套用），或是剛從小組件開、之後沒換別的
        const ours = (last && smartTargets(z).has(last.id)) || (mark?.id === "z" + z.id && (!last || recallAt(last) <= mark.at + 3000));
        if (z.state === "active" || ours) smartNow.set(g, z.id);
      }
      // 智慧場景（自然光、大自然的色彩…）：照時間自動換；顏色拿它裡面各時段場景的顏色
      // 不屬於任何房間／區域的場景（Hue 內部用的、或房間刪掉後留下的）Hue App 不會顯示，這裡也不要
      const orphan = (g) => names.size > 0 && !names.has(g?.rid);
      for (const z of smart.data || []) {
        if (orphan(z.group)) continue;
        const targets = (z.week_timeslots || []).flatMap((w) => (w.timeslots || []).map((t) => t.target?.rid)).filter(Boolean);
        const cols = [...new Set(targets.flatMap((rid) => (byId.get(rid) ? colorsOf(byId.get(rid)) : [])))].slice(0, 3);
        sceneLights.set("z" + z.id, groupLight.get(z.group?.rid));
        sceneRoom.set("z" + z.id, z.group?.rid);
        items.push({ id: "z" + z.id, kind: "scene", smart: true, name: z.metadata?.name || "智慧場景", room: names.get(z.group?.rid) || "Hue", on: smartNow.get(z.group?.rid) === z.id, colors: cols });
      }
      for (const x of sc.data) {
        if (orphan(x.group)) continue;
        // 有色盤的場景才能「動態」（顏色在色盤裡流動）
        const canDynamic = (x.palette?.color?.length || 0) + (x.palette?.color_temperature?.length || 0) > 0;
        sceneAuto.set("v" + x.id, !!x.auto_dynamic);
        sceneLights.set("v" + x.id, groupLight.get(x.group?.rid));
        sceneRoom.set("v" + x.id, x.group?.rid);
        const g = x.group?.rid;
        const on = (!!x.status?.active && x.status.active !== "inactive")
          || (roomOn(x.group) && latest.get(g)?.id === x.id && !smartNow.has(g));
        items.push({ id: "v" + x.id, kind: "scene", name: x.metadata?.name || "場景", room: names.get(g) || "Hue", on, dynamicNow: x.status?.active === "dynamic_palette", canDynamic, autoDynamic: !!x.auto_dynamic, colors: colorsOf(x) });
      }
      // 剛點的場景：Bridge 要一兩秒才會更新，這段時間讀到的還是舊的，照使用者按的顯示（同房間只會亮一個）
      for (const it of items) {
        const p = picked.get(sceneRoom.get(it.id));
        if (p && Date.now() - p.at < PICK_MS) it.on = it.id === p.id;
      }
      return items;
    } catch (e) {
      if (e.bridgeChanged || e.busy) throw e;
      log("hue v2 unavailable", e.message);
      return null;
    }
  }

  // 房間（Hue App 裡的「房間」「區域」）和每一盞燈，統一成小組件用的格式
  async function state(force = true) {
    if (!paired()) return { needSetup: true };
    if (!force && live && fresh && Date.now() - fresh.at < 60000) return { items: fresh.items };
    const seen = changes;
    stale = false;
    try {
      const [lights, groups, newer] = await Promise.all([v1("lights"), v1("groups"), scenesV2()]);
      const scenes = newer ? {} : await v1("scenes").catch(() => ({}));
      if (Array.isArray(lights) && lights[0]?.error?.type === 1) return { needSetup: true, error: "Bridge 的金鑰失效了，請重新配對" };
      const items = [];
      for (const [id, g] of Object.entries(groups || {})) {
        if (!["Room", "Zone"].includes(g.type)) continue;
        items.push({
          id: "g" + id, kind: "room", name: g.name, cls: g.class || "",
          on: !!g.state?.any_on, all: !!g.state?.all_on,
          bri: g.action?.bri != null ? Math.round((g.action.bri / 254) * 100) : null,
          count: (g.lights || []).length,
          color: stateColor({ ...(g.action || {}), on: true }), canColor: !!g.action?.xy, canCt: !!g.action?.ct,
        });
      }
      if (newer) items.push(...newer);
      // （舊介面）場景：點一下就套用
      const roomName = (gid) => groups?.[gid]?.name || "";
      for (const [id, sc] of Object.entries(scenes && !Array.isArray(scenes) ? scenes : {})) {
        if (sc.recycle) continue; // Hue 自動產生的暫存場景
        const gid = sc.type === "GroupScene" ? String(sc.group || "0") : "0";
        const room = gid !== "0" ? roomName(gid) : "";
        items.push({ id: `s${id}@${gid}`, kind: "scene", name: sc.name, room: room || "全部的燈", sid: id, on: false });
      }
      // 每盞燈在哪個房間（小組件方塊上面那一行，像 iPhone「家庭」）
      const roomOf = {};
      for (const g of Object.values(groups || {})) if (g.type === "Room") for (const lid of g.lights || []) roomOf[lid] = g.name;
      for (const [id, l] of Object.entries(lights || {})) {
        items.push({
          id: "l" + id, kind: "light", name: l.name, room: roomOf[id] || "", cls: l.config?.archetype || "",
          on: !!l.state?.on, reachable: l.state?.reachable !== false,
          bri: l.state?.bri != null ? Math.round((l.state.bri / 254) * 100) : null,
          // 燈現在的顏色（面板的亮度條用這個顏色）；能不能調顏色／色溫
          color: stateColor({ ...(l.state || {}), on: true }), canColor: !!l.state?.xy, canCt: !!l.state?.ct,
        });
      }
      // 每個場景裡燈的顏色（要一個一個問，有快取）
      const need = items.filter((it) => it.sid && !(sceneColors.get(it.sid)?.at > Date.now() - 3600e3));
      await Promise.all(need.slice(0, 40).map(async (it) => {
        try {
          const d = await v1(`scenes/${it.sid}`);
          const cols = [...new Set(Object.values(d?.lightstates || {}).map(stateColor).filter(Boolean))].slice(0, 3);
          sceneColors.set(it.sid, { at: Date.now(), colors: cols });
        } catch {}
      }));
      for (const it of items) if (it.sid) it.colors = sceneColors.get(it.sid)?.colors || [];
      // 最後一格：全部關閉（跟 Hue 的小工具一樣）
      items.push({ id: "off", kind: "off", name: "全部關閉", room: "", on: false });
      if (seen === changes && !stale && ![...picked.values()].some((p) => Date.now() - p.at < PICK_MS)) fresh = { at: Date.now(), items }; // 讀到一半又有變動的不算
      lastItems = items;
      return { items };
    } catch (e) {
      const r = failed(e);
      return e.busy && lastItems ? { items: lastItems } : { ...r, offline: true }; // 只是太忙：先留著上次的畫面
    }
  }

  // 開／關：id 是 g房間 或 l燈；場景（s場景@房間）是「套用」
  async function set(id, on) {
    if (!paired()) return { error: "還沒配對" };
    const room = sceneRoom.get(id);
    if (!room) { picked.clear(); return send(id, on); } // 全部關閉、開關燈：以讀到的為準
    const before = picked.get(room), mine = { id: on ? id : "", at: Date.now() };
    picked.set(room, mine);
    const r = await send(id, on);
    if (picked.get(room) === mine) {
      if (!r.error) { mine.at = Date.now(); if (on && id[0] === "v") smartMark.delete(room); } // 換成一般場景：智慧場景不算在用了
      else if (before) picked.set(room, before);
      else picked.delete(room);
    }
    return r;
  }
  async function send(id, on) {
    if (id === "off") return act(() => v1("groups/0/action", "PUT", { on: false }));
    const vm = String(id).match(/^([vz])([0-9a-f-]{36})$/i);
    if (vm) {
      const smart = vm[1] === "z";
      // 正在用的場景再點一下：關掉這個場景所在房間的燈（智慧場景也先停下來）
      if (on === false) {
        if (smart) await v2(`smart_scene/${vm[2]}`, "PUT", { recall: { action: "deactivate" } }).catch(() => {});
        for (const [g, m] of smartMark) if (m.id === id) smartMark.delete(g);
        const gl = sceneLights.get(id);
        return gl ? act(() => v2(`grouped_light/${gl}`, "PUT", { on: { on: false } })) : { error: "找不到這個場景的房間" };
      }
      if (smart) {
        const r = await act(() => v2(`smart_scene/${vm[2]}`, "PUT", { recall: { action: "activate" } }));
        if (r.ok && sceneRoom.get(id)) smartMark.set(sceneRoom.get(id), { id, at: Date.now() });
        return r;
      }
      // 一般場景：預設照 Hue App 的設定（有開「自動播放」就動態，速度、亮度用場景自己存的）；
      // 使用者在管理程式另外選了靜態／動態（慢、中、快）才照那個
      const pref = H().sceneMode?.[id] || { mode: "auto" };
      const dynamic = pref.mode === "dynamic" || (pref.mode === "auto" && sceneAuto.get(id));
      if (pref.mode === "dynamic" && typeof pref.speed === "number") await v2(`scene/${vm[2]}`, "PUT", { speed: pref.speed }).catch(() => {});
      return act(() => v2(`scene/${vm[2]}`, "PUT", { recall: { action: dynamic ? "dynamic_palette" : "active" } }));
    }
    const sm = String(id).match(/^s([\w-]+)@(\d+)$/);
    if (sm) return act(() => v1(`groups/${sm[2]}/action`, "PUT", { scene: sm[1] }));
    const path = lightPath(id);
    return path ? act(() => v1(path, "PUT", { on: !!on })) : { error: "不認得的裝置" };
  }
  // g房間／l燈 → 舊介面的路徑
  const lightPath = (id) => {
    const m = String(id).match(/^([gl])(\d+)$/);
    return m && (m[1] === "g" ? `groups/${m[2]}/action` : `lights/${m[2]}/state`);
  };

  // 顏色：{ ct: mired（153 冷白～500 暖黃） } 或 { hex: "#ff8800" }（會換成 Hue 的 xy 色座標）
  async function setColor(id, c = {}) {
    if (!paired()) return { error: "還沒配對" };
    const path = lightPath(id);
    if (!path) return { error: "這個不能調顏色" };
    const body = { on: true };
    if (typeof c.ct === "number") body.ct = Math.round(Math.min(500, Math.max(153, c.ct)));
    else if (/^#[0-9a-f]{6}$/i.test(c.hex || "")) body.xy = hexToXy(c.hex);
    else return { error: "顏色格式不對" };
    return act(() => v1(path, "PUT", body));
  }

  // 亮度 1～100%（會順便打開）
  async function setBri(id, pct) {
    if (!paired()) return { error: "還沒配對" };
    const path = lightPath(id);
    if (!path) return { error: "這個不能調亮度" };
    const bri = Math.min(254, Math.max(1, Math.round((Number(pct) / 100) * 254) || 1));
    return act(() => v1(path, "PUT", { on: true, bri }));
  }

  // 即時同步：聽 Bridge 的事件（CLIP v2 eventstream），在 Hue App、手機、牆上開關改了就馬上通知
  let events = null, eventsRetry = null;
  function watch(onChange) {
    stopWatch();
    if (!paired()) return;
    let timer = null;
    events = bridge.events(H().ip, unseal(H().key), {
      onOpen: () => { live = true; fresh = null; },
      onEvent() {
        touch();
        clearTimeout(timer);
        timer = setTimeout(onChange, 250);
      },
      onEnd() {
        live = false;
        events = null;
        clearTimeout(eventsRetry);
        eventsRetry = setTimeout(() => watch(onChange), 10000); // 斷了 10 秒後重連（Bridge 太舊沒有事件就一直靠每 10 秒讀一次）
      },
    });
  }
  function stopWatch() {
    clearTimeout(eventsRetry);
    live = false;
    events?.close();
    events = null;
  }

  return {
    watch, stopWatch,
    discover, pair, unpair, state, set, setBri, setColor,
    info: () => ({ paired: paired(), ip: H().ip, hidden: H().hidden || {}, order: H().order || [], sceneMode: H().sceneMode || {}, icons: H().icons || {} }),
    setPrefs({ hidden, order, sceneMode, icons } = {}) {
      if (icons && typeof icons === "object") {
        // 內建圖示名稱（可以加「.顏色」），或自己挑的照片（管理程式先縮成小圖，每張最多約 80KB）
        const ok = (v) => /^[a-z_]{1,20}(\.[a-z]{1,10})?$/.test(v) || (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length < 80000);
        H().icons = Object.fromEntries(Object.entries(icons).filter(([, v]) => ok(String(v))).slice(0, 300).map(([k, v]) => [String(k).slice(0, 64), String(v)]));
      }
      // id 最長是 "v" + 36 字的 UUID，以前切到 20 字會對不上（藏不起來）
      if (hidden && typeof hidden === "object") H().hidden = Object.fromEntries(Object.entries(hidden).filter(([, v]) => v).map(([k]) => [String(k).slice(0, 64), true]));
      if (sceneMode && typeof sceneMode === "object") {
        H().sceneMode = Object.fromEntries(Object.entries(sceneMode).slice(0, 300).map(([k, v]) => [String(k).slice(0, 64), {
          mode: ["dynamic", "static"].includes(v?.mode) ? v.mode : "auto",
          speed: Math.min(1, Math.max(0, Number(v?.speed) || 0.5)),
        }]));
      }
      if (Array.isArray(order)) H().order = order.map(String).slice(0, 200);
      saveSettings();
    },
  };
}

module.exports = { createHue };
