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
  const ctx = { store, WIDGETS: {}, esc: String, setHTML: (pane, html) => { pane.html = html; } };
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
