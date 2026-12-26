const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const main = fs.readFileSync(require.resolve("../main.js"), "utf8");
const cut = (from, to) => main.slice(main.indexOf(from), main.indexOf(to, main.indexOf(from)));
const PACKET = { name: "AirPods Pro", model: 1, left: 80, right: 70, case: 60, chargeCase: true };

function setup(nearbyPods) {
  const sent = [];
  const ctx = {
    sent, settings: { widgets: { battery: true }, batteryWidget: { nearbyPods } },
    log() {}, evaluateDevices() {}, firstSnapshot: false, helperSend: (line) => sent.push(line),
  };
  // 只跑到 syncPods 裡送 pods 指令的那一行，後面是音樂小組件的事
  vm.runInNewContext(cut("let pods = null;", "// 捷徑傳來的") + cut("function syncPods()", "  // 音樂小組件") + "}", ctx);
  return ctx;
}

test("nearby AirPods are off by default", () => {
  assert.match(cut("const DEFAULTS = {", "\n};"), /batteryWidget: \{[^}]*\{\}[^}]*nearbyPods: false/);
});

test("nearby AirPods stay out of the battery widget unless turned on", () => {
  const off = setup(false);
  off.syncPods();
  off.handlePods(PACKET);
  assert.deepEqual(off.sent, ["pods off"]);
  assert.equal(off.podsDevices(Date.now(), []).length, 0);

  const on = setup(true);
  on.syncPods();
  on.handlePods(PACKET);
  assert.deepEqual(on.sent, ["pods on"]);
  assert.deepEqual([...on.podsDevices(Date.now(), [])].map((d) => d.id), ["airpods-adv", "airpods-adv-case"]);
});
