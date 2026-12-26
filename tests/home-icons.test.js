const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const read = (f) => fs.readFileSync(require.resolve("../" + f), "utf8");
const ctx = vm.createContext({});
vm.runInContext(["renderer/icons.js", "renderer/home-icons.js", "renderer/devices.js"].map(read).join("\n") +
  "\nObject.assign(globalThis, { HOME_ICONS, HOME_COLORS, HOME_ICON_ALIAS, HOME_ICON_EXTRA, ICON_PATHS, homeIconName, homeIconColor, homeIconHTML });", ctx);
const scene = { id: "s", kind: "scene", name: "血月" };
// hue.js 存檔時的檢查，抓出來測，避免新圖示存不進去
const saved = new RegExp(/const ok = \(v\) => \/(.+?)\/\.test/.exec(read("hue.js"))[1]);

test("every icon the picker offers can be saved and drawn, with or without a color", () => {
  assert.equal(Object.keys(ctx.HOME_ICONS).length, 130);
  assert.equal(Object.keys(ctx.HOME_COLORS).length, 12);
  const names = [...Object.keys(ctx.HOME_ICONS), ...[...ctx.HOME_ICON_EXTRA].map(([k]) => k)];
  for (const name of names) {
    assert.ok(ctx.HOME_ICONS[name] || ctx.ICON_PATHS[name], name);
    assert.match(name, saved);
    assert.match(`${name}.yellow`, saved);
    assert.equal(ctx.homeIconName(scene, { s: `${name}.yellow` }), name);
    assert.equal(ctx.homeIconColor(scene, { s: `${name}.yellow` }), "#f7cf46");
  }
});

test("icons chosen before still work, and a color can be set without choosing an icon", () => {
  for (const [old, now] of Object.entries(ctx.HOME_ICON_ALIAS)) {
    assert.ok(ctx.HOME_ICONS[now], now);
    assert.equal(ctx.homeIconHTML(old), ctx.homeIconHTML(now));
  }
  assert.equal(ctx.homeIconName(scene, { s: "auto.red" }), ctx.homeIconName(scene, {}));
  assert.equal(ctx.homeIconColor(scene, { s: "auto.red" }), "#eb4e46");
  assert.equal(ctx.homeIconColor(scene, { s: "moon" }), "");
  assert.match(ctx.homeIconHTML("data:image/jpeg;base64,AA"), /^<img/);
});
