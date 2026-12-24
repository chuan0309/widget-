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
  ["AirPods", "buds"], ["AirPods Pro 2", "buds"], ["AirPods Pro 充電盒", "budscase"],
  ["AirPods Max", "headphones"], ["WH-1000XM5", "headphones"],
  ["MX Master 3S M", "mouse"], ["Magic Mouse", "mouse"], ["Bluetooth Mouse", "mouse"],
  ["NuPhy Air60 V2-3", "keyboard"], ["Magic Keyboard", "keyboard"],
  ["DualSense Wireless Controller", "gamepad"], ["Xbox Wireless Controller", "gamepad"], ["Gamepad", "gamepad"],
  ["HomePod mini", "speaker"], ["JBL Flip 6", "speaker"], ["MacBook Air", "laptop"],
  ["Desktop PC", "pc"], ["Bluetooth Accessory", "other"], ["Galaxy Tab", "tablet"],
  ["Bluetooth Keyboard", "keyboard"], ["Bluetooth Speaker", "speaker"],
];

test("device families and supported models have distinct artwork with valid SVG references", () => {
  const drawings = new Set();
  for (const [name, type] of samples) {
    assert.equal(deviceType(name), type, name);
    const svg = deviceArtFor(name, type);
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
