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
  ["INZONE Buds", "inzone"], ["INZONE Buds", "inzone", "inzoneLeft"], ["INZONE Buds", "inzone", "inzoneRight"], ["AirPods", "buds"], ["AirPods Pro 2", "buds"], ["AirPods Pro 充電盒", "budscase"],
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
  const bluetooth = { notifyConnect: true, muted: {} };
  const ctx = { devices: [], firstSnapshot: false, settings: { bluetooth }, showPopup: d => notices.push(d.joined) };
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
  bluetooth.notifyConnect = false;
  ctx.handleInzone([93, 95, 16]);
  assert.deepEqual(notices, ["左耳", "右耳", "左右耳"]);
});

test("INZONE popup labels each active side, including a real 0% reading", () => {
  const source = fs.readFileSync(require.resolve("../renderer/popup.js"), "utf8");
  const el = { dataset: {}, classList: { toggle() {} }, style: {} };
  const batt = { querySelectorAll: () => [] }, sub = {};
  const ctx = { document: { body: el, getElementById: id => ({ batt, sub })[id] || el }, deviceType, deviceArtFor, setGlass() {} };
  vm.runInNewContext(source.slice(0, source.indexOf("let glassKey")), ctx);
  ctx.render({ name: "INZONE Buds", left: 0, right: 79, joined: "左右耳" })();
  assert.equal(sub.textContent, "左右耳已連線");
  assert.match(batt.innerHTML, /左.*0%.*右.*79%/);
  ctx.render({ name: "INZONE Buds", left: null, right: 78, joined: "右耳" })();
  assert.doesNotMatch(batt.innerHTML, /左|0%/);
  assert.match(batt.innerHTML, /右.*78%/);
});

test("each device offers its original art plus the spins that really exist", () => {
  const { deviceMotions, deviceMotion, deviceSpinFor } = renderer;
  const pad = "DualSense Wireless Controller", dir = `${__dirname}/../renderer/`, seen = new Set();
  for (const [name, type, preferred, motions, auto] of [
    ["INZONE Buds", "inzone", undefined, ["gemini", "3d"], "gemini"],
    ["iPhone 16 Pro", "phone", undefined, ["gemini", "3d"], "gemini"],
    ["iPad Air", "tablet", undefined, ["gemini"], "gemini"],
    ["MX Master 3S M", "mouse", undefined, ["gemini", "3d"], "gemini"],
    ["NuPhy Air60 V2-3", "keyboard", undefined, ["gemini", "3d"], "gemini"],
    [pad, "gamepad", undefined, ["gemini", "3d"], "gemini"],
    [pad, "gamepad", "dualsenseBlack", ["gemini", "3d"], "gemini"],
    ["INZONE Buds", "inzone", "inzoneLeft", [], "still"],
    ["Magic Keyboard", "keyboard", undefined, [], "still"],
    ["Xbox Wireless Controller", "gamepad", undefined, [], "still"],
    ["Unknown", "other", undefined, [], "still"],
  ]) {
    assert.deepEqual([...deviceMotions(name, type, preferred)], motions, name);
    assert.equal(deviceMotion(name, type, preferred), auto, name);
    assert.equal(deviceMotion(name, type, preferred, "__proto__"), auto, name);
    assert.equal(deviceSpinFor(name, type, preferred, "still"), null, name);
    for (const m of motions) {
      const file = deviceSpinFor(name, type, preferred, m);
      assert.ok(fs.statSync(dir + file).size > 50000, file);
      seen.add(file);
    }
  }
  assert.equal(seen.size, fs.readdirSync(dir + "spin").length); // 沒有用不到的檔案
});

test("motion choice is saved per device kind and ignores unknown values", () => {
  const main = fs.readFileSync(require.resolve("../main.js"), "utf8");
  const ctx = { NOTIFICATION_MODELS: require("../renderer/devices").NOTIFICATION_MODELS, MOTIONS: ["still", "gemini", "3d"], settings: { bluetooth: { motion: {} } },
    patch: { bluetooth: { motion: { iphone: "3d", ipad: "still", mouse: "bad", constructor: "3d" } } } };
  vm.runInNewContext(main.slice(main.indexOf("if (patch.bluetooth)"), main.indexOf('if ("weatherAuto" in patch)')), ctx);
  assert.deepEqual(ctx.settings.bluetooth.motion, { iphone: "3d", ipad: "still" });
});

test("card slides back up when closing instead of shrinking into the notch pill", () => {
  const css = require("node:fs").readFileSync(require("node:path").join(__dirname, "../renderer/popup.css"), "utf8");
  assert.match(css, /body\.card \.notch\.pill:not\(\.open\) \.notch-bg \{ transform: translateY\(calc\(-100% - 40px\)\)/);
});
