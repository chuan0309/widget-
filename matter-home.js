// Matter：用 matter.js 當「第二個控制器」加入你的 Matter 設備（多重管理）
// - 不會影響 iPhone 家庭 App、Tapo App 原本的控制；完全在家裡網路，不用帳號、不經過雲端
// - 配對：在 iPhone 家庭 App 對設備按「開啟配對模式」拿到 11 碼（或 MT: 開頭的 QR 內容），貼進管理程式
// - 讀到的冷氣（溫控器）、電扇、開關會變成「家庭」小組件的方塊
// 這個檔案不依賴 Electron，CI 會拿模擬的 Matter 冷氣直接測

const path = require("path");

const KIND_ORDER = { ac: 0, fan: 1, switch: 2 };

function createMatterHome({ storageDir, log = () => {}, onChange = () => {} }) {
  let M = null;           // 延後載入 matter.js（很大，用到才載）
  let controller = null;
  let starting = null;
  const nodes = new Map(); // nodeId(string) → PairedNode
  const connecting = new Map();
  const modePower = new Map(); // 只有 Thermostat 的橋接設備以 SystemMode 表示開關
  let changeTimer = null;
  const changed = () => {
    // 同一批回報只重讀一次，連續回報也不能一直推遲刷新。
    changeTimer ??= setTimeout(() => { changeTimer = null; onChange(); }, 200);
  };
  const lastMode = new Map(); // 冷氣上次的模式（關掉再開時回到這個）
  // 上次讀成功的樣子：Wi-Fi 設備偶爾一兩次沒回應很正常，這時候先顯示上次的，連續 3 次都讀不到才當作離線
  // （以前一讀失敗那格就變暗，看起來像冷氣被關掉，下一次又亮回來）
  const lastGood = new Map(); // 方塊 id → 方塊
  const fails = new Map();    // 方塊 id 或 "n"+設備 id → 連續失敗幾次
  const miss = (key) => { const k = (fails.get(key) || 0) + 1; fails.set(key, k); return k; };

  function lib() {
    if (M) return M;
    const main = require("@matter/main");
    M = {
      Environment: main.Environment,
      CommissioningController: require("@project-chip/matter.js").CommissioningController,
      types: require("@matter/main/types"),
      // 只載用到的幾種設備：整包 clusters（一百多種）載進來要多吃大約 36 MB
      clusters: Object.assign({}, ...["on-off", "thermostat", "fan-control", "bridged-device-basic-information", "general-commissioning"]
        .map((name) => require(`@matter/main/clusters/${name}`))),
    };
    return M;
  }

  async function start() {
    if (controller) return controller;
    starting ||= (async () => {
      const { Environment, CommissioningController } = lib();
      const env = Environment.default;
      env.vars.set("storage.path", storageDir);
      env.vars.set("log.level", "warn");
      const c = new CommissioningController({
        environment: { environment: env, id: "glass-widgets" },
        autoConnect: false,
        adminFabricLabel: "Glass Widgets",
      });
      await c.start();
      controller = c;
      log("matter started", c.getCommissionedNodes().length);
      return c;
    })().finally(() => { starting = null; });
    return starting;
  }

  const hasPaired = async () => (await start()).getCommissionedNodes().length > 0;

  // 11 碼／21 碼的手動配對碼，或 QR 碼內容（MT:...）
  function parseCode(code) {
    const { ManualPairingCodeCodec, QrPairingCodeCodec } = lib().types;
    const s = String(code || "").trim();
    if (/^MT:/i.test(s)) {
      const d = QrPairingCodeCodec.decode(s.toUpperCase())[0];
      return { identifierData: { longDiscriminator: d.discriminator }, passcode: d.passcode };
    }
    const digits = s.replace(/\D/g, "");
    if (digits.length !== 11 && digits.length !== 21) throw new Error("配對碼要是 11 碼數字（或 MT: 開頭的 QR 內容）");
    const d = ManualPairingCodeCodec.decode(digits);
    return { identifierData: { shortDiscriminator: d.shortDiscriminator }, passcode: d.passcode };
  }

  async function pair(code, { knownAddress } = {}) {
    let parsed;
    try { parsed = parseCode(code); } catch (e) { return { error: e.message }; }
    try {
      const c = await start();
      const { GeneralCommissioning } = lib().clusters;
      const nodeId = await c.commissionNode({
        commissioning: { regulatoryLocation: GeneralCommissioning.RegulatoryLocationType.IndoorOutdoor, regulatoryCountryCode: "XX" },
        discovery: { identifierData: parsed.identifierData, discoveryCapabilities: { onIpNetwork: true }, ...(knownAddress ? { knownAddress } : {}) },
        passcode: parsed.passcode,
      });
      log("matter paired", String(nodeId));
      return { ok: true, nodeId: String(nodeId) };
    } catch (e) {
      log("matter pair failed", e.message);
      return { error: "配對失敗：" + (e.message || e) + "（配對碼 15 分鐘內有效；電腦和設備要在同一個網路）" };
    }
  }

  async function openNode(nodeId, key) {
    const n = await (await start()).getNode(nodeId);
    // initialized 也包含從磁碟恢復的資料。控制器關閉了 autoConnect，
    // 即便已有本機資料，也必須連線才能收到其他控制器的變更。
    n.events.attributeChanged.on(({ path, value }) => {
      if (nodes.get(key) !== n) return;
      const id = `m${key}-${path.endpointId}`;
      if (path.attributeName === "systemMode" && modePower.has(id) && Number.isInteger(value)) {
        if (value) lastMode.set(id, value);
        const report = { id, mode: value, on: value !== 0 };
        modePower.set(id, report);
        const old = lastGood.get(id);
        if (old) lastGood.set(id, { ...old, ...report, reachable: true });
        onChange(report);
      } else if (["systemMode", "onOff", "occupiedCoolingSetpoint", "occupiedHeatingSetpoint",
        "localTemperature", "fanMode", "percentSetting", "reachable"].includes(path.attributeName)) {
        changed();
      }
    });
    n.events.initializedFromRemote.on(() => {
      if (nodes.get(key) === n) changed();
    });
    n.connect({ autoSubscribe: true, subscribeMinIntervalFloorSeconds: 1 });
    nodes.set(key, n);
    return n;
  }

  async function node(nodeId) {
    const key = String(nodeId);
    let n = nodes.get(key);
    if (!n || n.isClosed) {
      if (!connecting.has(key)) {
        connecting.set(key, openNode(nodeId, key).finally(() => connecting.delete(key)));
      }
      n = await connecting.get(key);
    }
    if (!n.initialized) {
      await new Promise((resolve, reject) => {
        const ready = () => { clearTimeout(timer); n.events.initialized.off(ready); resolve(); };
        const timer = setTimeout(() => {
          n.events.initialized.off(ready);
          reject(new Error("設備沒有回應"));
        }, 20000);
        n.events.initialized.on(ready);
      });
    }
    return n;
  }

  const cl = (ep, cluster) => ep.getClusterClient(cluster.Complete ?? cluster.Cluster ?? cluster);
  // 所有 endpoint（包含橋接器底下的子設備）：Tapo 這類「橋接器」會把冷氣、電扇掛在下一層，
  // 只看第一層會只看到橋接器本身
  const all = (n) => {
    const seen = new Map();
    const walk = (ep) => {
      if (!ep) return;
      const num = ep.getNumber?.();
      if (num != null && seen.has(num)) return;
      if (num != null) seen.set(num, ep);
      for (const c of ep.getChildEndpoints?.() || []) walk(c);
      for (const c of ep.parts?.values?.() || []) walk(c);
    };
    for (const ep of n.parts?.values?.() || []) walk(ep);
    for (const ep of n.getDevices?.() || []) walk(ep);
    seen.delete(0);
    return [...seen.values()];
  };
  const logged = new Set();
  // 第一次讀到這個設備時，把結構寫進 debug.log（之後有問題比較好查）
  function logStructure(id, n) {
    if (logged.has(String(id))) return;
    logged.add(String(id));
    try {
      log("matter node", String(id), all(n).map((ep) => `${ep.getNumber()}:${ep.getDeviceTypes?.().map((d) => d.name || d.code).join("+")}[${ep.getAllClusterClients?.().map((c) => c.name).join(",")}]`).join(" "));
    } catch (e) { log("matter node structure failed", e.message); }
  }

  async function nameOf(ep, n) {
    const { BridgedDeviceBasicInformation } = lib().clusters;
    try {
      const b = cl(ep, BridgedDeviceBasicInformation);
      const label = b && (await b.getNodeLabelAttribute()) || (b && (await b.getProductNameAttribute?.()));
      if (label) return label;
    } catch {}
    // matter.js 自己取的名字（MA-roomairconditioner、endpoint1…）不好看，改用設備名稱或種類
    if (ep.name && !/^(endpoint|MA-)/i.test(ep.name)) return ep.name;
    return null;
  }
  // 這台冷氣有哪些模式：看設備說它能冷、能暖、有沒有自動（Matter 的 feature 和 ControlSequenceOfOperation）
  // 讀不到就回 null（小組件列出冷氣、暖氣）
  const modeCache = new Map();
  const badModes = new Map(); // 方塊 id → 試過但冷氣不接受的模式
  const MODE_NAMES = { 1: "自動", 3: "冷氣", 4: "暖氣", 7: "送風", 8: "除濕" };
  async function acModes(t, id) {
    const bad = badModes.get(id);
    const ok = (list) => (list && bad ? list.filter((m) => !bad.has(m)) : list);
    if (modeCache.has(id)) return ok(modeCache.get(id));
    let out = null;
    try {
      const f = t.supportedFeatures || {};
      const seq = await t.getControlSequenceOfOperationAttribute(false).catch(() => null); // 0、1 只能冷；2、3 只能暖；4、5 都可以
      const cool = f.cooling !== false && seq !== 2 && seq !== 3;
      const heat = f.heating !== false && seq !== 0 && seq !== 1;
      // 只列冷氣、暖氣：實測 Tapo 遙控冷氣收到「送風」會直接關機（不會回報錯誤），自動、除濕也不保證，
      // 寧可少列也不要按了出錯
      out = [...(cool ? [3] : []), ...(heat ? [4] : [])];
    } catch {}
    if (out) modeCache.set(id, out);
    return ok(out);
  }
  const KIND_NAMES = { ac: "冷氣", fan: "電扇", switch: "開關" };

  // 所有配對過的設備 → 小組件方塊
  // 狀態一律直接問設備（true＝不要用快取）：以前讀到快取裡的舊值，關掉之後還顯示開著，
  // 再點就一直送「關閉」，看起來像沒反應
  async function state() {
    const c = await start();
    const { OnOff, Thermostat, FanControl } = lib().clusters;
    const items = [];
    for (const id of c.getCommissionedNodes()) {
      let n;
      try { n = await node(id); fails.delete(`n${id}`); }
      catch (e) {
        const old = [...lastGood.values()].filter((it) => it.id.startsWith(`m${id}-`));
        if (old.length && miss(`n${id}`) < 3) { items.push(...old); continue; }
        log("matter node unreachable", String(id), e.message);
        items.push(...(old.length ? old.map((it) => ({ ...it, reachable: false })) : [{ id: `m${id}`, kind: "switch", name: "Matter 設備", room: "沒有回應", on: false, reachable: false }]));
        continue;
      }
      logStructure(id, n);
      const eps = all(n).filter((ep) => cl(ep, Thermostat) || cl(ep, FanControl) || cl(ep, OnOff));
      // 設備名稱（例如「AC」）只在這個設備只有一個功能時用，不然冷氣和電扇會叫同一個名字
      const nodeLabel = eps.length === 1 ? n.basicInformation?.nodeLabel || null : null;
      for (const ep of eps) {
        const t = cl(ep, Thermostat), f = cl(ep, FanControl), o = cl(ep, OnOff);
        if (!t && !f && !o) continue;
        const kind = t ? "ac" : f ? "fan" : "switch";
        const base = { id: `m${id}-${ep.getNumber()}`, name: (await nameOf(ep, n)) || nodeLabel || KIND_NAMES[kind], room: "", reachable: true };
        try {
          if (t) {
            if (o) modePower.delete(base.id);
            else if (!modePower.has(base.id)) modePower.set(base.id, null);
            const before = modePower.get(base.id);
            let mode = await t.getSystemModeAttribute(true);
            if (!Number.isInteger(mode)) throw new Error("冷氣未回報模式");
            const power = o ? await o.getOnOffAttribute(true) : null;
            const local = await t.getLocalTemperatureAttribute(true).catch(() => null);
            const cool = await t.getOccupiedCoolingSetpointAttribute(true).catch(() => null);
            const heat = await t.getOccupiedHeatingSetpointAttribute(true).catch(() => null);
            const modes = await acModes(t, base.id);
            // 抓取溫度期間可能已收到新模式，避免把過期的電源狀態寫回離線快取。
            const latest = modePower.get(base.id);
            if (latest && latest !== before) mode = latest.mode;
            if (mode) lastMode.set(base.id, mode);
            const sp = mode === 4 ? heat ?? cool : cool ?? heat; // 暖氣看暖氣的設定溫度
            items.push({ ...base, kind: "ac", on: o ? !!power : mode !== 0, mode, temp: local != null ? local / 100 : null, setpoint: sp != null ? sp / 100 : null, modes });
          } else if (f) {
            const pct = await f.getPercentSettingAttribute(true).catch(() => null);
            const fm = await f.getFanModeAttribute(true);
            const on = o ? await o.getOnOffAttribute(true) : fm !== 0;
            items.push({ ...base, kind: "fan", on: !!on, pct: pct ?? null });
          } else {
            items.push({ ...base, kind: "switch", on: !!(await o.getOnOffAttribute(true)) });
          }
          lastGood.set(base.id, items[items.length - 1]);
          fails.delete(base.id);
        } catch (e) {
          const old = lastGood.get(base.id);
          if (old && miss(base.id) < 3) items.push(old);
          else {
            log("matter read failed", base.id, e.message);
            items.push(old ? { ...old, reachable: false } : { ...base, kind: t ? "ac" : f ? "fan" : "switch", on: false, reachable: false });
          }
        }
      }
    }
    return items.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
  }

  function endpointOf(id) {
    const m = String(id).match(/^m(\d+)-(\d+)$/);
    if (!m) throw new Error("不認得的設備");
    return { nodeId: m[1], ep: Number(m[2]) };
  }

  // action：{ on: true/false } ／ { setpoint: 24 } ／ { pct: 50 }
  async function set(id, action = {}) {
    try {
      const { nodeId, ep } = endpointOf(id);
      const { OnOff, Thermostat, FanControl, types } = { ...lib().clusters, types: lib().types };
      const n = await node(BigInt(nodeId));
      const e = all(n).find((x) => x.getNumber() === ep);
      if (!e) throw new Error("找不到這個設備");
      const o = cl(e, OnOff), t = cl(e, Thermostat), f = cl(e, FanControl);
      if ("on" in action) {
        if (o) await (action.on ? o.on() : o.off());
        else if (t) await t.setSystemModeAttribute(action.on ? (lastMode.get(id) || 3) : 0);
        else if (f) await f.setFanModeAttribute(action.on ? 3 /* 高 */ : 0);
      }
      // 模式：1 自動、3 冷氣、4 暖氣、7 送風、8 除濕（Matter 溫控器的 SystemMode）
      // 先開電源再換模式（有些冷氣關著的時候不理模式）；冷氣不接受這個模式就記下來，選單之後不再列出
      if (typeof action.mode === "number" && t) {
        const wasOff = o && !("on" in action) && !(await o.getOnOffAttribute(true).catch(() => true));
        if (wasOff) await o.on();
        try { await t.setSystemModeAttribute(action.mode); }
        catch (e) {
          log("matter mode rejected", id, action.mode, e.message);
          if (wasOff) await o.off().catch(() => {}); // 本來關著就關回去，不要變成用舊模式開著
          (badModes.get(id) || badModes.set(id, new Set()).get(id)).add(action.mode);
          return { error: `這台冷氣不接受「${MODE_NAMES[action.mode] || action.mode}」模式`, badMode: action.mode };
        }
        lastMode.set(id, action.mode);
      }
      if (typeof action.setpoint === "number" && t) {
        const v = Math.round(Math.min(30, Math.max(16, action.setpoint)) * 100);
        const mode = action.mode ?? lastMode.get(id);
        if (mode === 4) await t.setOccupiedHeatingSetpointAttribute(v);
        else await t.setOccupiedCoolingSetpointAttribute(v);
      }
      if (typeof action.pct === "number" && f) {
        await f.setPercentSettingAttribute(Math.round(Math.min(100, Math.max(0, action.pct))));
      }
      return { ok: true };
    } catch (e) {
      log("matter set failed", id, e.message);
      return { error: e.message || String(e) };
    }
  }

  function clearNodes() {
    clearTimeout(changeTimer);
    changeTimer = null;
    nodes.clear();
    modePower.clear();
    lastGood.clear();
    fails.clear();
    lastMode.clear();
    modeCache.clear();
    badModes.clear();
    logged.clear();
  }

  async function unpairAll() {
    const c = await start();
    for (const id of c.getCommissionedNodes()) {
      try { await (await node(id)).decommission(); } catch (e) { log("matter decommission failed", e.message); }
    }
    clearNodes();
  }

  async function close() {
    for (const n of nodes.values()) { try { n.close(); } catch {} }
    clearNodes();
    if (controller) { try { await controller.close(); } catch {} controller = null; }
  }

  return { start, hasPaired, pair, state, set, unpairAll, close, parseCode };
}

module.exports = { createMatterHome, defaultStorage: (userData) => path.join(userData, "matter") };
