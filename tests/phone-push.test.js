const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { createPhonePush, KINDS } = require("../phone-push");

const MIN = 60e3, HOUR = 60 * MIN;
// 用真的 HTTP 打進去；時間和「還在不在」是假的
async function setup(t, devices) {
  const env = { t: 1e12, home: true, mac: "AA", presence: 0, reports: [] };
  const settings = { phonePush: { on: true, token: "secret123456", ...(devices && { devices }) } };
  const pp = createPhonePush(settings, () => {}, {
    loopbackOnly: true,
    now: () => env.t, probe: async () => ({ alive: env.home, mac: env.home ? env.mac : null }),
    onPresence: () => env.presence++, onReport: (k, st) => env.reports.push([k, st.level, st.charging]),
  });
  pp.apply();
  t.after(() => { settings.phonePush.on = false; pp.apply(); });
  while (pp.info().status === "starting") await new Promise((r) => setTimeout(r, 5));
  assert.equal(pp.info().status, "on");
  const get = (q) => fetch(`http://127.0.0.1:${pp.info().port}/phone?t=secret123456${q}`).then((r) => r.status);
  const minutes = async (n) => { for (let i = 0; i < n; i++) { env.t += MIN; await pp.tick(); } };
  const shown = () => pp.list().filter((d) => d.present).map((d) => `${d.kind} ${d.level}`).join();
  return { env, settings, pp, get, minutes, shown };
}

test("each device has its own url; old iPhone urls still work", async (t) => {
  const { get, shown, env, pp } = await setup(t);
  assert.equal(await get("&charging=1&level=63"), 200);
  assert.equal(await get("&d=ipad&charging=0&level=0.41"), 200);
  assert.equal(await get("&d=watch&level=88"), 200);
  assert.equal(await get("&d=toaster&level=5"), 400);
  assert.equal(await get("&d=constructor&level=5"), 400);
  assert.equal((await fetch(`http://127.0.0.1:${pp.info().port}/phone?t=wrong`)).status, 403);
  assert.equal(shown(), "iphone 63,ipad 41,watch 88");
  assert.deepEqual(env.reports, [["iphone", 63, true], ["ipad", 41, false], ["watch", 88, null]]);
  assert.match(pp.info().devices.ipad.plugUrl, /&d=ipad&charging=1&level=$/);
  assert.doesNotMatch(pp.info().devices.iphone.plugUrl, /&d=/);
});

test("manual iPad updates include zero and leave saved charger state intact", async (t) => {
  const { pp, get, shown } = await setup(t);
  await get("&d=ipad&charging=1&level=8");
  const { levelUrl } = pp.info().devices.ipad;
  assert.equal((await fetch(levelUrl + "0")).status, 200);
  assert.equal(pp.info().devices.ipad.last.charging, true);
  assert.equal((await fetch(levelUrl + "-2")).status, 400);
  assert.equal(shown(), "ipad 0");
});

test("staying home without touching the charger never hides it; leaving does; coming back shows it", async (t) => {
  const { env, get, minutes, shown } = await setup(t);
  await get("&charging=0&level=80");
  await minutes(26 * 60);
  assert.equal(shown(), "iphone 80");
  env.home = false; await minutes(9);
  assert.equal(shown(), "iphone 80"); // 螢幕關著偶爾不回應，不能馬上拿掉
  env.home = true; await minutes(1);
  env.home = false; await minutes(9);
  assert.equal(shown(), "iphone 80");
  await minutes(1);
  assert.equal(shown(), "");
  assert.equal(env.presence, 1);
  env.home = true; env.mac = "BB"; await minutes(3); // 同一個 IP 被別台裝置拿去用
  assert.equal(shown(), "");
  env.mac = "AA"; await minutes(1);
  assert.equal(shown(), "iphone 80");
  assert.equal(env.presence, 2);
});

test("a network where probing never works falls back to 12 hours", async (t) => {
  const { env, get, minutes, shown } = await setup(t);
  env.home = false;
  await get("&level=50");
  await minutes(11 * 60);
  assert.equal(shown(), "iphone 50");
  await minutes(61);
  assert.equal(shown(), "");
});

test("after a restart a saved device shows only once it is found; old watch readings expire", async (t) => {
  const st = { charging: false, level: 70, at: 1e12 - 13 * HOUR, ip: "192.168.1.5", mac: "AA", ok: true };
  const { shown, minutes, env } = await setup(t, { iphone: { ...st }, watch: { ...st } });
  assert.equal(shown(), "");
  await minutes(1);
  assert.equal(shown(), "iphone 70");
  assert.equal(env.presence, 1);
});

test("main.js merges pushed devices with Bluetooth ones", () => {
  const main = fs.readFileSync(require.resolve("../main.js"), "utf8");
  const a = main.indexOf("function mergePushed("), b = main.indexOf("function handleDevices(");
  const lastSeen = new Map([["bt1", 5]]);
  const ctx = { lastSeen };
  vm.runInNewContext(main.slice(a, b), ctx);
  const p = { kind: "iphone", ...KINDS.iphone, present: true, level: 60, charging: true, freshLevel: null, freshCharging: true };
  const run = (list, x) => { ctx.mergePushed(list, [{ ...p, ...x }]); return JSON.parse(JSON.stringify(list)); };
  const bt = (o) => ({ id: "bt1", name: "Chuan's iPhone", connected: true, battery: 72, ...o });
  assert.deepEqual(run([bt()]), [bt({ charging: true })]); // 藍牙連著：電量用藍牙的
  assert.equal(run([bt()], { freshLevel: 61 })[0].battery, 61);
  const off = run([bt({ connected: false, battery: null })]);
  assert.equal(off.length, 1);
  assert.deepEqual([off[0].id, off[0].connected, off[0].passive, off[0].battery], ["bt1", true, true, 60]);
  assert.equal(run([])[0].id, "push-iphone");
  assert.equal(run([bt({ connected: false })], { present: false })[0].connected, false); // 離開家
  assert.equal(run([], { present: false }).length, 0);
});

test("the watch can report charging, which expires because taking it off the charger is silent", async (t) => {
  const { get, minutes, pp, env } = await setup(t);
  await get("&d=watch&charging=1&level=55");
  assert.deepEqual(env.reports, [["watch", 55, true]]); // 會跳瀏海通知
  await minutes(110);
  assert.equal(pp.list()[0].charging, true);
  await minutes(15);
  assert.equal(pp.list()[0].charging, false);
  assert.equal(pp.list()[0].present, true);
  assert.match(pp.info().devices.watch.plugUrl, /&d=watch&charging=1&level=$/);
});

test("a removed device disappears at once and stays away until it is added back", async (t) => {
  const { get, shown, pp, env } = await setup(t);
  await get("&charging=0&level=80");
  await get("&d=watch&charging=1&level=80");
  const before = env.presence;
  pp.setRemoved("watch", true);
  assert.equal(shown(), "iphone 80");
  assert.equal(env.presence, before + 1);
  assert.equal(await get("&d=watch&charging=1&level=70"), 200); // 舊捷徑又跑了
  assert.equal(shown(), "iphone 80");
  assert.equal(env.reports.length, 2);
  assert.equal(pp.info().devices.watch.removed, true);
  pp.setRemoved("watch", false);
  assert.equal(shown(), "iphone 80");
  await get("&d=watch&charging=0&level=55");
  assert.equal(shown(), "iphone 80,watch 55");
  pp.setRemoved("__proto__", true);
});
