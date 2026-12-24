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
