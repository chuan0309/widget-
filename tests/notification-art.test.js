const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const renderer = {};
renderer.window = renderer;
for (const name of ["devices", "devart"]) {
  vm.runInNewContext(fs.readFileSync(require.resolve("../renderer/" + name), "utf8"), renderer);
}
const { deviceType, deviceArtFor } = renderer;

const samples = [
  ["iPhone", "phone"], ["Pixel 10", "phone"], ["iPad Air", "tablet"], ["Apple Watch", "watch"],
  ["INZONE Buds", "inzone"], ["AirPods", "buds"], ["AirPods Pro 2", "buds"], ["AirPods Pro 充電盒", "budscase"],
  ["AirPods Max", "headphones"], ["WH-1000XM5", "headphones"],
  ["MX Master 3S M", "mouse"], ["Magic Mouse", "mouse"], ["Bluetooth Mouse", "mouse"],
  ["NuPhy Air60 V2-3", "keyboard"], ["Magic Keyboard", "keyboard"],
  ["DualSense Wireless Controller", "gamepad"], ["Xbox Wireless Controller", "gamepad"], ["Gamepad", "gamepad"],
  ["HomePod mini", "speaker"], ["JBL Flip 6", "speaker"], ["MacBook Air", "laptop"],
  ["Desktop PC", "pc"], ["Bluetooth Accessory", "other"], ["Galaxy Tab", "tablet"],
  ["DualSense Wireless Controller", "gamepad", "dualsenseBlack"],
  ["Bluetooth Keyboard", "keyboard"], ["Bluetooth Speaker", "speaker"],
];

test("device families and supported models have distinct artwork with valid SVG references", () => {
  const drawings = new Set();
  for (const [name, type, preferred] of samples) {
    assert.equal(deviceType(name), type, name);
    const svg = deviceArtFor(name, type, preferred);
    assert.match(svg, /^<svg class="art"/);
    assert.doesNotMatch(svg, /NaN|undefined/);
    assert.doesNotMatch(svg, /feDropShadow|<filter/);
    assert.ok(!drawings.has(svg), name);
    drawings.add(svg);
    const ids = [...svg.matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
    assert.equal(new Set(ids).size, ids.length, name);
    for (const match of svg.matchAll(/url\(#([^)]+)\)/g)) assert.ok(ids.includes(match[1]), name);
    for (const match of svg.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.includes(match[1]), name);
  }
});

test("accessory names take priority over a phone or earbuds mentioned in their name", () => {
  assert.equal(deviceType("AirPods Charging Case"), "budscase");
  assert.equal(deviceType("iPhone 的 AirPods Max"), "headphones");
  assert.equal(deviceType("Bose QuietComfort Earbuds"), "buds");
  assert.equal(deviceType("Keyboard for iPad"), "keyboard");
  assert.equal(deviceType("Unknown", 0x10c), "laptop");
  assert.equal(deviceType("Unknown", 0x11c), "tablet");
  assert.equal(deviceArtFor("iPhone 手機充電盒", "budscase"), renderer.deviceArt("budscase"));
});

test("custom pictures take priority, and battery updates reuse the current image", () => {
  const source = fs.readFileSync(require.resolve("../renderer/popup.js"), "utf8");
  const el = { dataset: {}, classList: { toggle() {} }, firstChild: {}, style: {} };
  const dev = { dataset: {}, firstChild: {} };
  let writes = 0;
  Object.defineProperty(dev, "innerHTML", { set(html) { writes++; this.markup = html; } });
  const ctx = { document: { body: el, getElementById: id => id === "dev" ? dev : el }, deviceType, deviceArtFor, setGlass() {} };
  vm.runInNewContext(source.slice(0, source.indexOf("let glassKey")), ctx);
  const item = { name: "iPad", battery: 80, id: "pad", pic: "data:image/png;base64,example" };
  ctx.render(item);
  ctx.render({ ...item, battery: 81 });
  assert.equal(dev.firstChild.src, item.pic);
  assert.equal(writes, 1);
  ctx.render({ ...item, pic: null });
  assert.equal(dev.markup, renderer.deviceArtFor("iPad", "tablet"));
  assert.notEqual(dev.markup, renderer.deviceArt("tablet"));
  ctx.render({ ...item, pic: null, battery: 79 });
  assert.equal(writes, 2);
});

test("only the five requested notification families plus Sony earbuds are eligible", () => {
  const { notificationKind, notificationName, NOTIFICATION_MODELS } = require("../renderer/devices");
  for (const [kind, name] of Object.entries(NOTIFICATION_MODELS)) assert.equal(notificationKind({ name }), kind);
  for (const name of ["AirPods", "AirPods Pro 充電盒", "Apple Watch", "INZONE Buds 充電盒",
    "Xbox Wireless Controller", "Aero Buds Pro", "iPhone 15", "iPhone 16 Pro Max", "iPad Pro", "Galaxy Tab", "Pixel phone"]) {
    assert.equal(notificationKind({ name }), null, name);
  }
  assert.equal(notificationName({ name: "iPhone" }), "iPhone 16 Pro");
  assert.equal(notificationName({ name: "iPad" }), "iPad Air");
});

test("two DualSense controllers keep their identity, appearance and mute settings", () => {
  const main = fs.readFileSync(require.resolve("../main.js"), "utf8");
  const name = "DualSense Wireless Controller";
  const ctx = { notificationKind: renderer.notificationKind, settings: { bluetooth: { muted: {}, artwork: {} } } };
  vm.runInNewContext(main.slice(main.indexOf("function mergeSameDevice("), main.indexOf("const lowAlerted")), ctx);
  const list = ctx.mergeSameDevice([
    { name, id: "one", connected: true, battery: 55 }, { name, id: "two", connected: false },
    { name: "INZONE Buds", id: "usb", connected: true }, { name: "INZONE Buds", id: "bt" },
  ]);
  assert.equal(list.length, 3);
  assert.equal(list[1].connected, false);
  assert.equal(list[1].battery, undefined);
  ctx.devices = list;
  const patch = main.slice(main.indexOf("if (patch.bluetooth)"), main.indexOf('if ("weatherAuto" in patch)'));
  ctx.patch = { bluetooth: { artwork: { one: "dualsense", two: "dualsenseBlack", unknown: "woodTower" }, mute: { one: true } } };
  vm.runInNewContext(patch, ctx);
  const { muted, artwork } = ctx.settings.bluetooth;
  assert.deepEqual(muted, { one: true });
  assert.deepEqual(artwork, { one: "dualsense", two: "dualsenseBlack" });
  const auto = deviceArtFor(name, "gamepad");
  assert.equal(deviceArtFor(name, "gamepad", artwork.one), auto);
  assert.notEqual(deviceArtFor(name, "gamepad", artwork.two), auto);
  ctx.patch = { bluetooth: { artwork: { one: "__proto__", two: "" } } };
  vm.runInNewContext(patch, ctx);
  assert.deepEqual(artwork, { one: "dualsense" });
});

test("INZONE alerts on newly active sides only and respects mute", () => {
  const main = fs.readFileSync(require.resolve("../main.js"), "utf8");
  const notices = [];
  const bluetooth = { notifyConnect: true, muted: {} }, batteryWidget = { removed: {} }, settings = { bluetooth, batteryWidget };
  const ctx = { devices: [], firstSnapshot: false, settings, saveSettings() {}, log() {}, showPopup: d => notices.push(d.joined) };
  vm.runInNewContext(main.slice(main.indexOf("let inzoneLevels"), main.indexOf("function handleDevices(")) + `
    function evaluateDevices() {
      devices = [{ name: "INZONE Buds", id: "USB-INZONEBUDS" }];
      addInzoneBattery(devices, inzoneLevels);
    }`, ctx);
  vm.runInContext("initialInzone = true", ctx);
  ctx.handleInzone([85, 87, 20]); // 先前已連線，啟動時保持安靜
  for (const v of [null, [null, null, 18], [100, null, 18], [98, null, 18], [98, 96, 17], [98, 96, 17],
    [null, 96, 17], null, [94, 96, 16], null]) ctx.handleInzone(v);
  bluetooth.muted["USB-INZONEBUDS"] = true;
  ctx.handleInzone([93, null, 16]);
  bluetooth.muted = {};
  ctx.handleInzone(null);
  batteryWidget.removed["USB-INZONEBUDS"] = "INZONE Buds"; // 整台移除的也不通知
  ctx.handleInzone([93, null, 16]);
  batteryWidget.removed = {};
  bluetooth.notifyConnect = false;
  ctx.handleInzone([93, 95, 16]);
  assert.deepEqual(notices, ["左耳", "右耳", "左右耳"]);
  ctx.handleInzone([null, 60, 16]);
  assert.deepEqual([...settings.inzoneLast], [93, 60]); // 放回盒子的那一耳記住最後的電量
});

test("INZONE popup: one bud in the case shows L and R, both out shows one ring, like AirPods", () => {
  const source = fs.readFileSync(require.resolve("../renderer/popup.js"), "utf8");
  const el = { dataset: {}, classList: { toggle() {} }, style: {} };
  const batt = { querySelectorAll: () => [] }, sub = {};
  const ctx = { document: { body: el, getElementById: id => ({ batt, sub })[id] || el }, deviceType, deviceArtFor, deviceSpinFor: renderer.deviceSpinFor, deviceIcon: (t) => `<${t}>`, setGlass() {} };
  vm.runInNewContext(source.slice(0, source.indexOf("let glassKey")), ctx);
  const rings = (d) => {
    ctx.render({ name: "INZONE Buds", shape: "card", last: [79, 76], ...d });
    assert.doesNotMatch(batt.innerHTML, /[左右盒]/);
    return batt.innerHTML.split('<span class="lv">').slice(1).map((h) => [h.match(/aria-label="(.)"/)?.[1] || (h.includes("<inzonecase>") ? "case" : ""), h.match(/([\d—]+%?)<\/i>/)[1], h.includes("bolt")].join(" "));
  };
  assert.deepEqual(rings({ left: 78, right: null, box: 92 }), ["L 78% false", "R 76% true", "case 92% false"]);
  assert.deepEqual(rings({ left: null, right: 0, box: null }), ["L 79% true", "R 0% false"]);
  assert.deepEqual(rings({ left: 85, right: null, box: 0, last: undefined }), ["L 85% false", "R — true", "case 0% false"]);
  assert.deepEqual(rings({ left: 85, right: 77, box: 92 }), [" 77% false", " 92% false"]);
  assert.deepEqual(rings({ left: 85, right: 77, box: 92, shape: "notch" }), [" 77% false"]);
});

test("each known device gets its one spin and nothing is left unused", () => {
  const { deviceSpinFor } = renderer, pad = "DualSense Wireless Controller", dir = `${__dirname}/../renderer/`;
  const files = [["INZONE Buds", "inzone"], ["", "inzonecase"], ["iPhone 16 Pro", "phone"], ["iPad Air", "tablet"], ["MX Master 3S M", "mouse"],
    ["NuPhy Air60 V2-3", "keyboard"], [pad, "gamepad"], [pad, "gamepad", "dualsenseBlack"]].map((d) => deviceSpinFor(...d));
  for (const file of files) assert.ok(fs.statSync(dir + file).size > 50000, file);
  assert.deepEqual(files.map((f) => f.slice(5)).sort(), fs.readdirSync(dir + "spin").sort());
  for (const d of [["AirPods", "buds"], ["Magic Keyboard", "keyboard"], ["Xbox Wireless Controller", "gamepad"], ["Unknown", "other"], ["x", "constructor"]])
    assert.equal(deviceSpinFor(...d), null, d[0]);
});

test("card slides back up when closing instead of shrinking into the notch pill", () => {
  const css = require("node:fs").readFileSync(require("node:path").join(__dirname, "../renderer/popup.css"), "utf8");
  assert.match(css, /body\.card \.notch\.pill:not\(\.open\) \.notch-bg \{ transform: translateY\(calc\(-100% - 40px\)\)/);
});
