const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const devices = fs.readFileSync(require.resolve("../renderer/devices.js"), "utf8");
const host = fs.readFileSync(require.resolve("../renderer/host.js"), "utf8");
const start = host.indexOf("const battTrend");
const end = host.indexOf("\n};", host.indexOf("WIDGETS.battery =")) + 3;

function setup(items) {
  const store = { devices: items.map((it, id) => ({ id, connected: true, ...it })), batteryPrefs: {} };
  const ctx = { store, WIDGETS: {}, esc: String, icon: () => "", setHTML: (pane, html) => { pane.html = html; } };
  vm.runInNewContext(devices + "\n" + host.slice(start, end), ctx);
  return {
    store,
    render(pane, size = "s") {
      ctx.WIDGETS.battery.render(pane, { size, battPage: 0 });
      return pane.html;
    },
  };
}

test("disconnecting a device fills the empty slot with the next visible device", () => {
  const { store, render } = setup(["iPhone", "iPad", "Apple Watch", "MX Master", "Keyboard"].map(name => ({ name, battery: 60 })));
  const pane = {};
  assert.doesNotMatch(render(pane), /Keyboard/);
  store.devices[1].connected = false;
  const html = render(pane);
  assert.doesNotMatch(html, /iPad/);
  assert.match(html, /Keyboard/);
  assert.equal(html.match(/class="bring"/g).length, 4);
});

test("charging masks follow the bolt, stay stable on refresh and are unique across panes", () => {
  const { render } = setup([
    { name: "AirPods", battery: 15, charging: true },
    { name: "AirPods Case", battery: 100, charging: true },
  ]);
  const pane = {};
  const html = render(pane);
  assert.equal(render(pane), html);
  const both = html + render({});
  const ids = [...both.matchAll(/<mask id="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, 4);
  for (const id of ids) assert.ok(both.includes('mask="url(#' + id + ')"'));
  assert.doesNotMatch(html, /var\(--red\)|bbolt|undefined/);
  const bolts = [...html.matchAll(/<path transform="translate\([^"]+" d="([^"]+)" fill="([^"]+)"/g)];
  assert.deepEqual(bolts.map(m => m[2]), ["black", "white", "black", "var(--green)"]);
  assert.equal(new Set(bolts.map(m => m[1])).size, 1);
});

test("unplugging removes the notch and restores low battery color without changing arc length", () => {
  const { render, store } = setup([{ name: "iPhone", battery: 15, charging: true }]);
  const pane = {};
  const arc = html => html.match(/class="fill"[^>]+stroke-dasharray="([^"]+)"/)[1];
  const charging = render(pane);
  store.devices[0].charging = false;
  const unplugged = render(pane);
  assert.doesNotMatch(unplugged, /<mask|bbolt/);
  assert.match(unplugged, /var\(--red\)/);
  assert.equal(arc(charging), arc(unplugged));
});

test("small and medium never show more than four devices; only large shows more", () => {
  const { render } = setup(Array.from({ length: 6 }, (_, i) => ({ name: `Device ${i}`, battery: 60 })));
  const shown = (size) => new Set(render({}, size).match(/Device \d/g)).size;
  assert.deepEqual(["s", "m", "l"].map(shown), [4, 4, 6]);
});

test("percentage and list layouts keep their existing charging indicators", () => {
  const { render, store } = setup([{ name: "MX Master 3S", battery: 90, charging: true }]);
  for (const style of ["one", "arcs4"]) {
    store.batteryPrefs.small = style;
    const html = render({});
    assert.match(html, /class="bbolt"/);
    assert.match(html, /90%<\/span>/);
    assert.doesNotMatch(html, /undefined/);
  }
  assert.match(render({}, "m"), /class="bbig">90%/);
  assert.match(render({}, "l"), /bglyph charging/);
});

test("INZONE USB shows the lower earbud and separate case without guessed charging or alerts", () => {
  const main = fs.readFileSync(require.resolve("../main.js"), "utf8");
  const ctx = {};
  vm.runInNewContext(main.slice(main.indexOf("function addInzoneBattery("), main.indexOf("function handleDevices(")), ctx);
  const { store, render } = setup([]);
  const update = levels => {
    store.devices = [{ id: "USB-INZONEBUDS", name: "INZONE Buds", connected: true }];
    ctx.addInzoneBattery(store.devices, levels);
    assert.ok(store.devices.every(d => d.passive));
    return render({}, "m");
  };
  const both = update([30, 75, 20]);
  assert.match(both, /INZONE Buds 30% · 左耳 30% · 右耳 75%/);
  assert.match(both, /INZONE Buds 充電盒 20%/);
  const single = update([null, 75, 30]);
  assert.match(single, /INZONE Buds 75% · 左耳 — · 右耳 75%/);
  assert.doesNotMatch(single, /bbolt/);
  assert.match(update([0, 100, 255]), /INZONE Buds 0%/);
  assert.equal(store.devices.length, 1);
  assert.doesNotMatch(update(null), /INZONE Buds/);
  assert.doesNotMatch(update([-1, 101, null]), /INZONE Buds/);
});

test("the most recently connected device comes first, and nothing rotates", () => {
  const main = fs.readFileSync(require.resolve("../main.js"), "utf8");
  const ctx = {};
  vm.runInNewContext(main.slice(main.indexOf("const STARTUP_MS"), main.indexOf("function evaluateDevices(")), ctx);
  const recent = { a: 100, b: 200 };
  const dev = (id, extra) => ({ id, name: id, battery: 50, connected: true, ...extra });
  const T = 1e6;
  let prev = [], cur;
  const step = (now, list) => { cur = list; const changed = ctx.stampRecent(cur, prev, now, recent); prev = cur; return changed; };
  assert.equal(step(T, [dev("a"), dev("b")]), false); // 開程式時本來就連著的，沿用上次的順序
  assert.equal(step(T + 5e3, [dev("a"), dev("b"), dev("c", { reportedAt: 150 })]), true);
  assert.deepEqual(cur.map(d => d.since), [100, 200, 150]);
  assert.equal(step(T + 60e3, [dev("a", { connected: false }), dev("b"), dev("c", { reportedAt: 150 })]), false);
  step(T + 90e3, [dev("a"), dev("b"), dev("c", { reportedAt: 150 })]); // a 重新連上
  assert.equal(recent.a, T + 90e3);
  step(T + 95e3, [dev("a"), dev("b"), dev("c", { reportedAt: T + 94e3 })]); // c 又回報
  step(T + 99e3, [dev("a"), dev("b"), dev("c", { reportedAt: T + 94e3 }), dev("d"), dev("e")]);
  const { store, render } = setup([]);
  store.devices = cur;
  store.batteryPrefs.order = ["b", "a"];
  const shown = html => [...html.matchAll(/batt-cell" title="(\w)/g)].map(m => m[1]).join("");
  const html = render({});
  assert.equal(shown(html), "deca"); // b 最久沒用，放不下
  assert.doesNotMatch(html, /class="dots"/);
});
