const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const dir = path.join(__dirname, "../renderer");
const window = {};
vm.runInNewContext(fs.readFileSync(path.join(dir, "spin.js"), "utf8"), { window });

test("spin advances exactly one frame per 60Hz refresh and keeps pace on other screens", () => {
  const { spinStep } = window;
  for (const dt of [1000 / 60, 1000 / 59.94, 16.1, 17.3]) assert.equal(spinStep(dt), 1);
  assert.equal(spinStep(1000 / 30), 2);
  assert.ok(Math.abs(spinStep(1000 / 120) - .5) < 1e-9);
  assert.equal(spinStep(400), 1); // 頓很久也不跳一大段
});

test("every spin file is a 360-frame, 60fps clip with colour stacked on alpha", () => {
  for (const f of fs.readdirSync(path.join(dir, "spin"))) {
    const b = fs.readFileSync(path.join(dir, "spin", f));
    assert.equal(b.toString("latin1", 0, 4), "DKIF", f);
    assert.deepEqual([b.readUInt16LE(12), b.readUInt16LE(14), b.readUInt32LE(16) / b.readUInt32LE(20)], [540, 760, 60], f);
    let n = 0;
    for (let p = b.readUInt16LE(6); p < b.length; p += 12 + b.readUInt32LE(p)) n++;
    assert.equal(n, 360, f);
  }
});

test("a spin plays exactly one turn, ends on the front and stops", async () => {
  const shown = [], raf = [];
  const gl = new Proxy({}, { get: (_t, k) => k === "texImage2D" ? (...a) => shown.push(a.at(-1).timestamp) : k === "getExtension" ? () => null : () => ({}) });
  const ctx = {
    window: {}, devicePixelRatio: 1, requestAnimationFrame: (f) => raf.push(f), cancelAnimationFrame: () => { raf.length = 0; },
    EncodedVideoChunk: class { constructor(o) { Object.assign(this, o); } },
    VideoDecoder: class {
      constructor(o) { this.o = o; this.decodeQueueSize = 0; }
      configure() { this.state = "configured"; }
      decode(c) { Promise.resolve().then(() => this.o.output({ timestamp: c.timestamp, close() {} })); }
      close() { this.state = "closed"; }
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(dir, "spin.js"), "utf8"), ctx);
  const spin = ctx.window.createSpin({ getContext: () => gl, clientWidth: 1, clientHeight: 1 }, async () => fs.readFileSync(path.join(dir, "spin", "mxmaster.ivf")));
  await spin.ready;
  let done = false;
  spin.done.then(() => { done = true; });
  spin.play();
  for (let i = 0; i < 500 && raf.length; i++) { raf.shift()(1000 + i * 1000 / 60); await new Promise((r) => setImmediate(r)); }
  assert.deepEqual(shown, Array.from({ length: 361 }, (_, i) => i)); // 第 360 格就是第一格（正面）
  assert.ok(done && spin.ended && !raf.length);
});

test("spins shown side by side wait for each other, so they stay at the same angle", async () => {
  const raf = [], drawn = [[], []], held = [];
  const ctx = {
    window: {}, devicePixelRatio: 1, requestAnimationFrame: (f) => raf.push(f), cancelAnimationFrame() {},
    EncodedVideoChunk: class { constructor(o) { Object.assign(this, o); } },
    VideoDecoder: class {
      constructor(o) { this.o = o; this.decodeQueueSize = 0; this.slow = ctx.made++ === 1; }
      configure() { this.state = "configured"; }
      decode(c) { const out = () => this.o.output({ timestamp: c.timestamp, close() {} }); this.slow && c.timestamp === 5 ? held.push(out) : held.length && this.slow ? held.push(out) : Promise.resolve().then(out); }
      close() { this.state = "closed"; }
    },
    made: 0,
  };
  vm.runInNewContext(fs.readFileSync(path.join(dir, "spin.js"), "utf8"), ctx);
  const file = fs.readFileSync(path.join(dir, "spin", "inzonecase.ivf")), group = [];
  const canvas = (i) => ({ getContext: () => new Proxy({}, { get: (_t, k) => k === "texImage2D" ? (...a) => drawn[i].push(a.at(-1).timestamp) : k === "getExtension" ? () => null : () => ({}) }), clientWidth: 1, clientHeight: 1 });
  const spins = [0, 1].map((i) => ctx.window.createSpin(canvas(i), async () => file, group));
  await Promise.all(spins.map((s) => s.ready));
  spins.forEach((s) => s.play());
  let now = 1000;
  const frame = async () => { now += 1000 / 60; raf.splice(0).forEach((f) => f(now)); await new Promise((r) => setImmediate(r)); };
  for (let i = 0; i < 12; i++) await frame();
  assert.deepEqual(drawn, [[0, 1, 2, 3, 4], [0, 1, 2, 3, 4]]); // 第二支卡在第 5 格，第一支也停下來等
  held.splice(0).forEach((f) => f());
  for (let i = 0; i < 3; i++) await frame();
  assert.deepEqual(drawn[0], drawn[1]);
  assert.ok(drawn[0].length > 5);
  spins.forEach((s) => s.stop());
});
