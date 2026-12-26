const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const path = require("node:path");
const vm = require("node:vm");
const Module = require("node:module");
const selfSigned = require("./self-signed");

const opened = [];
const electron = { shell: { openExternal: (u) => opened.push(u) }, net: { fetch }, safeStorage: { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from([...s].reverse().join("")), decryptString: (b) => [...b.toString()].reverse().join("") } };
const load = Module._load;
Module._load = (id, ...rest) => (id === "electron" ? electron : load(id, ...rest));
const { createBridge } = require("../hue-bridge");
const { createLogin, seal, unseal, imageData } = require("../login");
const { createHue } = require("../hue");
Module._load = load;

const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const listen = (server, port = 0) => new Promise((r) => server.listen(port, "127.0.0.1", () => r(server.address().port)));
const bridgeServer = (handler) => https.createServer(selfSigned(), handler);

test("the Hue certificate is remembered on first use, and an impostor never sees the key", async (t) => {
  const seen = [];
  const answer = (who) => (req, res) => { seen.push([who, req.url, req.headers["hue-application-key"]]); res.end('{"ok":true}'); };
  const real = bridgeServer(answer("real")), fake = bridgeServer(answer("fake"));
  const port = await listen(real), fakePort = await listen(fake);
  let pin = "";
  const make = (p) => createBridge({ getPin: () => pin, setPin: (v) => { pin = v; }, port: p, plainPort: p });
  const a = make(port), b = make(fakePort);
  t.after(() => { a.close(); b.close(); real.close(); fake.close(); });

  await Promise.all([1, 2, 3].map(() => a.request("127.0.0.1", "/clip/v2/resource/light", { key: "secret" }))); // 同時好幾條也只記一張
  assert.match(pin, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  const first = pin;
  await assert.rejects(b.request("127.0.0.1", "/api/secret/lights"), (e) => e.bridgeChanged === true);
  const ended = new Promise((r) => b.events("127.0.0.1", "secret", { onOpen: () => assert.fail("opened"), onEvent() {}, onEnd: r }));
  await ended;
  assert.equal(pin, first);
  assert.deepEqual(seen.map(([who]) => who), ["real", "real", "real"]);
});

test("a remembered Bridge never falls back to plain HTTP; a first-generation one may", async (t) => {
  let hits = 0;
  const plain = http.createServer((_q, res) => { hits++; res.end("[]"); });
  const plainPort = await listen(plain);
  const closed = http.createServer(); // 拿一個確定沒人在聽的埠
  const port = await listen(closed);
  await new Promise((r) => closed.close(r));
  const make = (pin) => createBridge({ getPin: () => pin, setPin: assert.fail, port, plainPort });
  const old = make(""), known = make("AA:BB");
  t.after(() => { old.close(); known.close(); plain.close(); });
  assert.deepEqual((await old.request("127.0.0.1", "/api/k/lights")).data, []);
  await assert.rejects(known.request("127.0.0.1", "/api/k/lights"), { code: "ECONNREFUSED" });
  assert.equal(hits, 1);
});

test("a slow reply after connecting fails once, and events arrive on the open stream", async (t) => {
  let stream;
  const s = bridgeServer((req, res) => { if (req.url === "/eventstream/clip/v2") { res.writeHead(200); res.write(": hi\n\n"); stream = res; } else if (req.url !== "/hang") res.end("{}"); });
  const port = await listen(s);
  const b = createBridge({ getPin: () => "", setPin() {}, port });
  t.after(() => { b.close(); s.closeAllConnections(); s.close(); });
  await assert.rejects(b.request("127.0.0.1", "/hang"), /timeout/);
  await b.request("127.0.0.1", "/ok"); // 逾時之後還能用
  let open;
  await new Promise((onEvent) => { open = b.events("127.0.0.1", "k", { onOpen: () => setTimeout(() => stream.write("data: [{}]\n\n"), 20), onEvent, onEnd: assert.fail }); });
  open.close();
});

// 假的 Bridge：一次超過 3 個請求就回「太忙」（內容是網頁），跟真的一樣
test("a busy Bridge never turns the active scene dark, and a tapped scene is the only one lit", async (t) => {
  const A = "00000000-0000-0000-0000-00000000000a", B = "00000000-0000-0000-0000-00000000000b", Z = "00000000-0000-0000-0000-0000000000cc";
  let busy = 0, now = 0, most = 0, denied = "", recalled = A, smartOn = false;
  const group = { rid: "r1" };
  const data = {
    room: () => [{ id: "r1", metadata: { name: "房間" }, services: [{ rtype: "grouped_light", rid: "gl" }] }],
    zone: () => [],
    grouped_light: () => [{ id: "gl", on: { on: true } }],
    scene: () => [A, B].map((id) => ({ id, group, metadata: { name: id === A ? "A" : "B" }, status: { active: "inactive", last_recall: id === recalled ? "2026-01-02T00:00:00Z" : "2026-01-01T00:00:00Z" } })),
    smart_scene: () => [{ id: Z, group, metadata: { name: "自然光" }, state: smartOn ? "active" : "inactive", week_timeslots: [] }],
  };
  const s = bridgeServer((req, res) => {
    most = Math.max(most, ++now);
    setTimeout(() => {
      now--;
      const type = req.url.split("/")[4];
      if (denied === type || busy > 0) { busy--; res.writeHead(429); return res.end("<html>Too Many Requests</html>"); }
      if (req.method === "PUT") return res.end('{"data":[],"errors":[]}');
      res.end(req.url.startsWith("/clip/") ? JSON.stringify({ data: data[type]() }) : "{}");
    }, 5);
  });
  const port = await listen(s);
  const mod = { exports: {} };
  vm.runInNewContext(read("hue.js"), {
    module: mod, setTimeout, clearTimeout, AbortSignal, console,
    require: (id) => id === "electron" ? electron : id === "./hue-bridge" ? { createBridge: (o) => createBridge({ ...o, port }) } : require(path.join(root, id)),
  });
  const hue = mod.exports.createHue({ hue: { ip: "127.0.0.1", key: seal("k") } }, () => {});
  t.after(() => { hue.unpair(); s.closeAllConnections(); s.close(); });
  const lit = async () => (await hue.state(true)).items.filter((x) => x.kind === "scene" && x.on).map((x) => x.name).join();

  busy = 3;
  assert.equal(await lit(), "A", "太忙要等一下再問");
  assert.ok(most <= 3, `同時問了 ${most} 個`);
  denied = "grouped_light";
  assert.equal(await lit(), "A", "一直讀不到燈的狀態：用上次的，不能當成關著");
  denied = "";

  // Bridge 還沒更新（recalled 還是 A）也要馬上只亮剛點的那個
  assert.equal((await hue.set("z" + Z, true)).ok, true);
  assert.equal(await lit(), "自然光");
  assert.equal((await hue.set("v" + B, true)).ok, true);
  assert.equal(await lit(), "B");
  recalled = B; // Bridge 更新好了
  denied = "scene";
  assert.match((await hue.set("v" + A, true)).error, /太忙/);
  denied = "";
  assert.equal(await lit(), "B", "沒套用成功就不能亮");
  assert.equal((await hue.set("v" + B, false)).ok, true);
  assert.equal(await lit(), "");
  await new Promise((r) => setTimeout(r, 4100)); // 過了幾秒，改回照 Bridge 說的，不會跳回之前點的自然光
  assert.equal(await lit(), "B");
});

test("Hue is only read again when something changed", async (t) => {
  let stream, reads = 0;
  const puts = [];
  const lights = { 1: { name: "A", state: { on: true, bri: 254, reachable: true } } };
  const s = bridgeServer((req, res) => {
    if (req.url === "/eventstream/clip/v2") { res.writeHead(200); res.write(": hi\n\n"); stream = res; return; }
    if (req.method === "PUT") {
      let body = "";
      req.on("data", (c) => (body += c)).on("end", () => { puts.push([req.url, JSON.parse(body)]); res.end(req.url.includes("/9/") ? '[{"error":{"description":"nope"}}]' : '[{"success":{}}]'); });
      return;
    }
    if (req.url.endsWith("/lights")) { reads++; return res.end(JSON.stringify(lights)); }
    res.end(req.url.startsWith("/clip/") ? '{"data":[]}' : "{}");
  });
  const port = await listen(s);
  const settings = { hue: { ip: "127.0.0.1", key: seal("k") } };
  let saved = 0;
  // 把連線模組換成測試的埠
  const mod = { exports: {} };
  vm.runInNewContext(read("hue.js"), {
    module: mod, setTimeout, clearTimeout, AbortSignal, console,
    require: (id) => id === "electron" ? electron : id === "./hue-bridge" ? { createBridge: (o) => createBridge({ ...o, port }) } : require(path.join(root, id)),
  });
  const hue = mod.exports.createHue(settings, () => saved++);
  t.after(() => { hue.stopWatch(); hue.unpair(); s.closeAllConnections(); s.close(); });

  await hue.state(false);
  await hue.state(false);
  assert.equal(reads, 2, "沒有即時通知的時候每次都要真的讀");
  assert.ok(settings.hue.cert && saved === 1, "已經配對的 Bridge 更新後會自動記住憑證");

  let changed;
  hue.watch(() => changed?.());
  while (!stream) await new Promise((r) => setTimeout(r, 10));
  await new Promise((r) => setTimeout(r, 30));
  const a = await hue.state(false), b = await hue.state(false);
  assert.equal(reads, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(a.items)), JSON.parse(JSON.stringify(b.items)));
  await hue.state(true);
  assert.equal(reads, 4, "強制讀取不能用舊的");

  const note = new Promise((r) => (changed = r));
  stream.write("data: [{}]\n\n");
  await note;
  await hue.state(false);
  assert.equal(reads, 5);

  assert.equal((await hue.set("l1", false)).ok, true);
  assert.equal((await hue.setBri("g2", 50)).ok, true);
  assert.equal((await hue.setColor("l1", { hex: "#ff0000" })).ok, true);
  assert.equal((await hue.set("off", true)).ok, true);
  assert.equal((await hue.set("l9", true)).error, "nope");
  assert.ok((await hue.set("../x", true)).error && (await hue.setBri("v1", 5)).error);
  assert.deepEqual(puts.map(([u]) => u), ["/api/k/lights/1/state", "/api/k/groups/2/action", "/api/k/lights/1/state", "/api/k/groups/0/action", "/api/k/lights/9/state"]);
  assert.deepEqual(puts[1][1], { on: true, bri: 127 });
  await hue.state(false);
  assert.equal(reads, 6, "自己動過燈也要重讀");
});

test("only addresses on the home network can be paired", async () => {
  const hue = createHue({}, assert.fail);
  for (const ip of ["8.8.8.8", "172.32.0.1", "192.168.1", "192.168.1.300", "10.0.0.1.5", "example.com", "1920168.1.1"]) assert.match((await hue.pair(ip)).error, /IP 格式不對/, ip);
});

test("browser sign-in checks the state, survives odd requests and spends the code once", async () => {
  const get = (u) => fetch(u, { headers: { connection: "close" } });
  let redirect, state, spent = 0;
  const login = createLogin();
  const start = () => login.start({
    path: "/cb", done: "好了", authUrl: (r, s) => { redirect = r; state = s; return "https://example.com/"; },
    async exchange(code, r) { spent++; assert.equal(r, redirect); if (code === "bad") throw new Error("<b>壞</b>"); return { name: code }; },
  });
  const until = async (n) => { while (opened.length < n) await new Promise((r) => setTimeout(r, 5)); };

  const first = start();
  await until(1);
  const second = start();
  assert.match((await first).error, /重新開始/);
  await until(2);
  const port = new URL(redirect).port;
  const raw = await new Promise((r) => { const q = http.request({ host: "127.0.0.1", port, path: "//", agent: false }, (res) => { res.resume(); r(res.statusCode); }); q.end(); });
  assert.equal(raw, 400);
  assert.equal((await get(`http://127.0.0.1:${port}/other`)).status, 404);
  assert.match(await (await get(`${redirect}?code=x&state=wrong`)).text(), /驗證失敗/);
  assert.equal(spent, 0);
  await get(`${redirect}?code=me&state=${state}`);
  assert.deepEqual(await second, { ok: true, name: "me" });

  const third = start();
  await until(3);
  const page = await (await get(`${redirect}?code=bad&state=${state}`)).text();
  assert.ok(!page.includes("<b>"));
  assert.equal((await third).error, "<b>壞</b>");

  const fourth = start();
  await until(4);
  login.cancel("已登出");
  assert.equal((await fourth).error, "已登出");
});

test("secrets round-trip and downloads that are not pictures are refused", async () => {
  assert.ok(seal("abc").startsWith("enc:") && !seal("abc").includes("abc"));
  assert.equal(unseal(seal("abc")), "abc");
  assert.equal(unseal(undefined), "");
  const res = (type, ok = true) => ({ ok, headers: new Headers(type ? { "content-type": type } : {}), arrayBuffer: async () => Buffer.from("x") });
  assert.equal(await imageData(res("image/png; charset=x")), "data:image/png;base64,eA==");
  assert.equal(await imageData(res("text/html")), null);
  assert.equal(await imageData(res("image/svg+xml")), null);
  assert.equal(await imageData(res("image/png", false)), null);
});

test("windows stay on our own pages, and the page never gets keys", () => {
  const main = read("main.js");
  const isPinterest = vm.runInNewContext(main.match(/const isPinterest = [^;]+;/)[0] + "isPinterest");
  for (const h of ["pinterest.com", "www.pinterest.com", "jp.pinterest.com", "pinterest.jp", "www.pinterest.co.uk", "pinterest.com.au"]) assert.ok(isPinterest(h), h);
  for (const h of ["pinterest.evil.com", "pinterest.com.evil.com", "notpinterest.com", "pinterest.example"]) assert.ok(!isPinterest(h), h);

  const handlers = {}, stop = [];
  const src = main.slice(main.indexOf('app.on("web-contents-created"'), main.indexOf("/* ───────── 小組件：全部放在"));
  let open, request, check;
  vm.runInNewContext(src + "\nlockPermissions();", {
    app: { on: (_e, f) => f(null, { setWindowOpenHandler: (g) => (open = g), on: (ev, g) => (handlers[ev] = g) }) },
    session: { defaultSession: { setPermissionRequestHandler: (f) => (request = f), setPermissionCheckHandler: (f) => (check = f) } },
  });
  assert.equal(open({ url: "https://example.com" }).action, "deny");
  handlers["will-navigate"]({ preventDefault: () => stop.push(1) });
  assert.equal(stop.length, 1);
  for (const [p, want] of [["media", false], ["geolocation", false], ["clipboard-read", false], ["clipboard-sanitized-write", true]]) {
    request(null, p, (v) => assert.equal(v, want, p));
    assert.equal(check(null, p), want);
  }

  const state = main.slice(main.indexOf("function managerState()"), main.indexOf('ipcMain.handle("mgr:get"'));
  const out = vm.runInNewContext(state + "managerState()", {
    settings: { tint: 1, hue: { key: "K1" }, cwa: { key: "K2" }, phonePush: { token: "K3" }, matter: {}, pinterest: { refreshToken: "K4" }, calendar: { google: { refreshToken: "K5" } }, spotify: { refreshToken: "K6" } },
    sysLight: true, devices: [], cwa: { hasKey: () => true }, locateInfo: {}, showVersion: String, IS_WIN11: true,
    app: { getLoginItemSettings: () => ({}), getVersion: () => "1", getPath: () => "" },
  });
  assert.ok(!/K[1-6]/.test(JSON.stringify(out)));
});

test("a crash while saving leaves the previous settings, and a damaged file is kept aside", () => {
  const main = read("main.js");
  const files = {};
  const calls = { broken: false };
  const fake = {
    mkdirSync() {}, existsSync: (f) => f in files,
    readFileSync: (f) => files[f],
    writeFileSync: (f, v) => { if (calls.broken) { files[f] = v.slice(0, 3); throw new Error("power"); } files[f] = v; },
    renameSync: (a, b) => { files[b] = files[a]; delete files[a]; },
    copyFileSync: (a, b) => { files[b] = files[a]; },
  };
  const load = main.slice(main.indexOf("const DEFAULTS = {"), main.indexOf("let settings = loadSettings()"));
  const save = main.slice(main.indexOf("function saveSettings()"), main.indexOf("/* ───────── 鎖住視窗"));
  const boot = () => vm.runInNewContext(`${load}\nlet settings = loadSettings();\n${save}\n({ settings, saveSettings })`, { fs: fake, path, SETTINGS_FILE: "/s.json", structuredClone });
  let a = boot();
  a.settings.tint = 77;
  a.saveSettings();
  assert.deepEqual(Object.keys(files), ["/s.json"]);
  assert.equal(boot().settings.tint, 77);
  files["/s.json"] = '{"tint":';
  assert.equal(boot().settings.tint, 30);
  assert.equal(files["/s.json.broken"], '{"tint":');
});

test("every local module main.js needs is packed into the app", () => {
  const { files } = require("../package.json").build;
  for (const f of fs.readdirSync(root).filter((x) => x.endsWith(".js"))) assert.ok(files.includes(f), `${f} 沒有放進 build.files`);
});
